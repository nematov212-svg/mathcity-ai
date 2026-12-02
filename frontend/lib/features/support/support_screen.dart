import 'dart:async';
import 'dart:convert';
import 'dart:io' show Platform;
import 'dart:math' as math;
import 'package:dio/dio.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:google_fonts/google_fonts.dart';
import 'package:image_picker/image_picker.dart';
import 'package:web_socket_channel/web_socket_channel.dart';
import '../../core/network/api_client.dart';
import '../../core/storage/storage_service.dart';
import '../../shared/providers/student_provider.dart';
import '../../shared/providers/support_provider.dart';

String _decodeHtmlEntities(String input) {
  return input
      .replaceAll('&amp;', '&')
      .replaceAll('&lt;', '<')
      .replaceAll('&gt;', '>')
      .replaceAll('&quot;', '"')
      .replaceAll('&#39;', "'")
      .replaceAll('&#x27;', "'");
}

class SupportMessageItem {
  final String id;
  final String senderType; // 'USER' or 'ADMIN'
  final String senderName;
  final String text;
  final String type; // 'text' or 'image'
  final String? attachmentUrl;
  final int? attachmentWidth;
  final int? attachmentHeight;
  final String status; // 'SENT' or 'READ'
  final DateTime createdAt;

  SupportMessageItem({
    required this.id,
    required this.senderType,
    required this.senderName,
    required this.text,
    this.type = 'text',
    this.attachmentUrl,
    this.attachmentWidth,
    this.attachmentHeight,
    this.status = 'SENT',
    required this.createdAt,
  });

  bool get isAdmin => senderType == 'ADMIN';
  bool get hasAttachment => attachmentUrl != null && attachmentUrl!.isNotEmpty;

  String? get fullAttachmentUrl {
    if (attachmentUrl == null || attachmentUrl!.isEmpty) return null;
    if (attachmentUrl!.startsWith('http://') || attachmentUrl!.startsWith('https://')) {
      final uri = Uri.tryParse(attachmentUrl!);
      if (uri != null &&
          uri.scheme == 'http' &&
          uri.host != 'localhost' &&
          uri.host != '127.0.0.1') {
        return uri.replace(scheme: 'https').toString();
      }
      return attachmentUrl;
    }
    // Normalize relative URL against API base URL
    final base = ApiClient().dio.options.baseUrl.replaceAll(RegExp(r'/api/?$'), '');
    final path = attachmentUrl!.startsWith('/') ? attachmentUrl! : '/$attachmentUrl';
    return '$base$path';
  }

  factory SupportMessageItem.fromJson(Map<String, dynamic> json) {
    final sender =
        (json['senderType'] ?? json['senderRole'] ?? 'USER').toString().toUpperCase();
    final rawImg = json['attachmentUrl']?.toString() ?? json['imageUrl']?.toString();
    final rawText = json['text']?.toString() ??
        json['message']?.toString() ??
        json['body']?.toString() ??
        '';
    return SupportMessageItem(
      id: json['id']?.toString() ?? '',
      senderType: sender,
      senderName: _decodeHtmlEntities(
        json['senderName']?.toString() ??
            (sender == 'ADMIN' ? 'MathCity Support' : 'Foydalanuvchi'),
      ),
      text: _decodeHtmlEntities(rawText),
      type: json['type']?.toString().toLowerCase() ?? (rawImg != null && rawImg.isNotEmpty ? 'image' : 'text'),
      attachmentUrl: rawImg,
      attachmentWidth: json['attachmentWidth'] is int ? json['attachmentWidth'] as int : null,
      attachmentHeight: json['attachmentHeight'] is int ? json['attachmentHeight'] as int : null,
      status: (json['status']?.toString().toUpperCase() == 'READ' ||
              (json['readAt'] != null && json['readAt'].toString().isNotEmpty))
          ? 'READ'
          : (json['status']?.toString() ?? 'SENT').toUpperCase(),
      createdAt: json['createdAt'] != null
          ? DateTime.tryParse(json['createdAt'].toString()) ?? DateTime.now()
          : DateTime.now(),
    );
  }
}

class SupportScreen extends ConsumerStatefulWidget {
  const SupportScreen({super.key});

  @override
  ConsumerState<SupportScreen> createState() => _SupportScreenState();
}

class _SupportScreenState extends ConsumerState<SupportScreen>
    with TickerProviderStateMixin {
  static const Color _primaryColor = Color(0xFF4C2FD1);
  static const Color _gradStart = Color(0xFF2A1778);
  static const Color _gradEnd = Color(0xFF6A45E6);
  static const Color _bgLight = Color(0xFFF4F3FB);
  static const Color _textDark = Color(0xFF1C1648);
  static const Color _onlineGreen = Color(0xFF36D98A);

  final TextEditingController _textController = TextEditingController();
  final ScrollController _scrollController = ScrollController();
  final FocusNode _inputFocusNode = FocusNode();
  final List<SupportMessageItem> _messages = [];
  final Set<String> _animatedMsgIds = <String>{};

  late final AnimationController _headerAnimController;
  late final AnimationController _ringsAnimController;
  late final AnimationController _pulseAnimController;
  late final AnimationController _typingAnimController;

  WebSocketChannel? _wsChannel;
  StreamSubscription? _wsSubscription;
  Timer? _wsRetryTimer;
  Timer? _pollTimer;
  Timer? _typingHideTimer;
  int _wsRetryDelaySec = 2;
  bool _isLoading = true;
  bool _isSending = false;
  bool _isConnected = false;
  bool _isAdminTyping = false;
  bool _isInputFocused = false;
  bool _reduceMotion = false;
  String? _errorMessage;

  XFile? _selectedImage;
  Uint8List? _selectedImageBytes;
  SupportUnreadNotifier? _unreadNotifier;

  final List<String> _quickPrompts = const [
    'Savolim bor',
    'Muammo yuz berdi',
    'Rahmat!',
  ];

  bool get _isTestEnv =>
      !kIsWeb && Platform.environment.containsKey('FLUTTER_TEST');

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _unreadNotifier = ref.read(supportUnreadProvider.notifier);
    final nextReduce = MediaQuery.disableAnimationsOf(context);
    if (nextReduce != _reduceMotion) {
      _reduceMotion = nextReduce;
      _syncAnimationLoops();
    }
  }

  void _syncAnimationLoops() {
    if (_reduceMotion || _isTestEnv) {
      _headerAnimController.value = 1.0;
      _ringsAnimController.stop();
      _pulseAnimController.stop();
      _typingAnimController.stop();
      return;
    }
    if (!_headerAnimController.isCompleted) {
      _headerAnimController.forward();
    }
    if (!_ringsAnimController.isAnimating) {
      _ringsAnimController.repeat();
    }
    if (!_pulseAnimController.isAnimating) {
      _pulseAnimController.repeat();
    }
    if (_isAdminTyping && !_typingAnimController.isAnimating) {
      _typingAnimController.repeat();
    } else if (!_isAdminTyping && _typingAnimController.isAnimating) {
      _typingAnimController.stop();
    }
  }

  @override
  void initState() {
    super.initState();
    _headerAnimController = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 500),
    );
    _ringsAnimController = AnimationController(
      vsync: this,
      duration: const Duration(seconds: 40),
    );
    _pulseAnimController = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 1600),
    );
    _typingAnimController = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 900),
    );
    _inputFocusNode.addListener(_handleFocusChange);

    if (!_isTestEnv) {
      _headerAnimController.forward();
      _ringsAnimController.repeat();
      _pulseAnimController.repeat();
    } else {
      _headerAnimController.value = 1.0;
    }

    Future.microtask(() {
      if (!mounted) return;
      _unreadNotifier?.setScreenActive(true);
    });
    _loadMessages();
    _connectWebSocket();
    _pollTimer = Timer.periodic(const Duration(seconds: 5), (_) {
      if (!mounted) return;
      if (!_isConnected) {
        _loadMessages(silent: true);
      }
    });
  }

  void _handleFocusChange() {
    if (!mounted) return;
    if (_isInputFocused != _inputFocusNode.hasFocus) {
      setState(() => _isInputFocused = _inputFocusNode.hasFocus);
    }
  }

  @override
  void dispose() {
    Future.microtask(() => _unreadNotifier?.setScreenActive(false));
    _typingHideTimer?.cancel();
    _pollTimer?.cancel();
    _pollTimer = null;
    _disconnectWebSocket();
    _inputFocusNode.removeListener(_handleFocusChange);
    _inputFocusNode.dispose();
    _headerAnimController.dispose();
    _ringsAnimController.dispose();
    _pulseAnimController.dispose();
    _typingAnimController.dispose();
    _textController.dispose();
    _scrollController.dispose();
    super.dispose();
  }

  Future<void> _loadMessages({bool silent = false}) async {
    if (!silent) {
      setState(() {
        _isLoading = true;
        _errorMessage = null;
      });
    }

    try {
      final res = await ApiClient().dio.get(
        '/support/messages',
        options: Options(
          validateStatus: (status) => true,
          sendTimeout: const Duration(seconds: 8),
          receiveTimeout: const Duration(seconds: 8),
        ),
      );
      if (res.statusCode == 200 && res.data != null && res.data['success'] == true) {
        final list = res.data['data'] as List<dynamic>? ?? [];
        final parsed = list
            .map((item) =>
                SupportMessageItem.fromJson(item as Map<String, dynamic>))
            .toList();

        if (mounted) {
          final hadNew = parsed.length > _messages.length;
          setState(() {
            _messages.clear();
            _messages.addAll(parsed);
            _isLoading = false;
            _errorMessage = null;
          });
          _unreadNotifier?.clearUnread();
          if (!silent || hadNew) _scrollToBottom();
        }
        return;
      } else if (!silent && _messages.isEmpty) {
        if (mounted) {
          setState(() {
            _isLoading = false;
            _errorMessage = res.data is Map && res.data['error'] != null
                ? res.data['error'].toString()
                : 'Xabarlarni yuklashda xatolik yuz berdi (${res.statusCode ?? ""})';
          });
        }
      } else if (mounted && _isLoading) {
        setState(() => _isLoading = false);
      }
    } catch (e) {
      if (!silent && _messages.isEmpty && mounted) {
        setState(() {
          _isLoading = false;
          _errorMessage = 'Internetga ulanib bo‘lmadi. Qayta urinib ko‘ring.';
        });
      } else if (mounted && _isLoading) {
        setState(() => _isLoading = false);
      }
    }
  }

  Future<void> _disconnectWebSocket() async {
    _wsRetryTimer?.cancel();
    _wsRetryTimer = null;
    try {
      await _wsSubscription?.cancel();
    } catch (_) {}
    _wsSubscription = null;
    try {
      await _wsChannel?.sink.close();
    } catch (_) {}
    _wsChannel = null;
  }

  Future<void> _connectWebSocket() async {
    try {
      await _disconnectWebSocket();

      final token = await StorageService.getAuthToken();
      if (token == null || token.isEmpty || !mounted) return;

      final baseUri = Uri.parse(ApiClient().dio.options.baseUrl);
      final wsScheme = baseUri.scheme == 'https' ? 'wss' : 'ws';
      final portStr = baseUri.hasPort ? ':${baseUri.port}' : '';
      final wsUrl =
          '$wsScheme://${baseUri.host}$portStr/ws?token=${Uri.encodeComponent(token)}';

      final channel = WebSocketChannel.connect(Uri.parse(wsUrl));
      _wsChannel = channel;

      // Handle handshake readiness or error gracefully without rethrowing
      channel.ready.then((_) {
        if (mounted && _wsChannel == channel) {
          _wsRetryDelaySec = 2; // Reset backoff on success
          setState(() => _isConnected = true);
        }
      }).catchError((dynamic _) {
        if (mounted && _wsChannel == channel) {
          setState(() => _isConnected = false);
        }
        _retryWebSocket();
      });

      _wsSubscription = channel.stream.listen(
        (data) {
          try {
            final json = jsonDecode(data.toString()) as Map<String, dynamic>;
            final type = json['type']?.toString();

            if (type == 'support:new_message' ||
                type == 'support:reply' ||
                type == 'new_support_message' ||
                type == 'support_reply' ||
                type == 'support_message') {
              final rawMsg = json['message'] ?? json['data'];
              if (rawMsg is Map<String, dynamic> && mounted) {
                final newMsg = SupportMessageItem.fromJson(rawMsg);
                setState(() {
                  if (newMsg.isAdmin) _isAdminTyping = false;
                  final existingIdx = _messages.indexWhere((m) => m.id == newMsg.id);
                  if (existingIdx >= 0) {
                    _messages[existingIdx] = newMsg;
                  } else {
                    _messages.add(newMsg);
                  }
                });
                _syncAnimationLoops();
                _scrollToBottom();
                if (newMsg.isAdmin || newMsg.senderType == 'SYSTEM') {
                  _unreadNotifier?.clearUnread();
                  unawaited(
                    ApiClient()
                        .dio
                        .post('/support/read')
                        .then<void>((_) {}, onError: (_) {}),
                  );
                }
              }
            } else if (type == 'support:typing' || type == 'typing') {
              final isTyping = json['isTyping'] == true || json['typing'] == true;
              final fromAdmin =
                  (json['senderRole'] ?? json['senderType'] ?? 'ADMIN')
                          .toString()
                          .toUpperCase() ==
                      'ADMIN';
              if (fromAdmin && mounted) {
                _typingHideTimer?.cancel();
                setState(() => _isAdminTyping = isTyping);
                _syncAnimationLoops();
                if (isTyping) {
                  _scrollToBottom();
                  _typingHideTimer = Timer(const Duration(seconds: 4), () {
                    if (!mounted) return;
                    setState(() => _isAdminTyping = false);
                    _syncAnimationLoops();
                  });
                }
              }
            } else if (type == 'messages_read' ||
                type == 'support:messages_read' ||
                type == 'read') {
              if (mounted) {
                setState(() {
                  for (var i = 0; i < _messages.length; i++) {
                    if (!_messages[i].isAdmin && _messages[i].status != 'READ') {
                      final old = _messages[i];
                      _messages[i] = SupportMessageItem(
                        id: old.id,
                        senderType: old.senderType,
                        senderName: old.senderName,
                        text: old.text,
                        type: old.type,
                        attachmentUrl: old.attachmentUrl,
                        attachmentWidth: old.attachmentWidth,
                        attachmentHeight: old.attachmentHeight,
                        status: 'READ',
                        createdAt: old.createdAt,
                      );
                    }
                  }
                });
              }
            } else if (type == 'auth_ok' || type == 'authenticated') {
              if (mounted) setState(() => _isConnected = true);
            } else if (type == 'user_updated' ||
                type == 'plan_granted' ||
                type == 'plan_updated' ||
                type == 'subscription_revoked' ||
                type == 'plan_revoked' ||
                type == 'subscription_expired') {
              // Real-time plan grant, revoke, or coin update pushed by Admin!
              ref.read(studentProvider.notifier).refreshProfile();
              if (type == 'plan_granted' && mounted) {
                final notice = json['message']?.toString() ?? 'Tarifingiz yangilandi!';
                ScaffoldMessenger.of(context).showSnackBar(
                  SnackBar(
                    content: Text(notice),
                    backgroundColor: const Color(0xFF10B981),
                    behavior: SnackBarBehavior.floating,
                  ),
                );
              } else if ((type == 'subscription_revoked' ||
                      type == 'plan_revoked') &&
                  mounted) {
                final notice = json['message']?.toString() ??
                    'Tarifingiz admin tomonidan bekor qilindi';
                ScaffoldMessenger.of(context).showSnackBar(
                  SnackBar(
                    content: Text(notice),
                    backgroundColor: const Color(0xFFE11D48),
                    behavior: SnackBarBehavior.floating,
                  ),
                );
              }
            }
          } catch (_) {}
        },
        onError: (_) {
          if (mounted) setState(() => _isConnected = false);
          _retryWebSocket();
        },
        onDone: () {
          if (mounted) setState(() => _isConnected = false);
          _retryWebSocket();
        },
        cancelOnError: true,
      );
    } catch (_) {
      if (mounted) setState(() => _isConnected = false);
      _retryWebSocket();
    }
  }

  void _retryWebSocket() {
    _wsRetryTimer?.cancel();
    if (!mounted || _isConnected) return;

    final delay = Duration(seconds: _wsRetryDelaySec);
    _wsRetryDelaySec = (_wsRetryDelaySec * 2).clamp(2, 30); // Exponential backoff

    _wsRetryTimer = Timer(delay, () {
      if (mounted && !_isConnected) {
        _connectWebSocket();
      }
    });
  }

  void _scrollToBottom() {
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (_scrollController.hasClients) {
        _scrollController.animateTo(
          _scrollController.position.maxScrollExtent,
          duration: const Duration(milliseconds: 250),
          curve: Curves.easeOut,
        );
      }
    });
  }

  Future<void> _pickImage(ImageSource source) async {
    try {
      final picker = ImagePicker();
      final picked = await picker.pickImage(
        source: source,
        maxWidth: 1920,
        maxHeight: 1920,
        imageQuality: 85,
      );
      if (picked != null) {
        final bytes = await picked.readAsBytes();
        setState(() {
          _selectedImage = picked;
          _selectedImageBytes = bytes;
        });
      }
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text('Rasm tanlashda xatolik: $e'),
            backgroundColor: Colors.redAccent,
            behavior: SnackBarBehavior.floating,
          ),
        );
      }
    }
  }

  void _showImagePickerSheet() {
    final isDark = Theme.of(context).brightness == Brightness.dark;
    showModalBottomSheet(
      context: context,
      backgroundColor: isDark ? const Color(0xFF1E1F2B) : Colors.white,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(20)),
      ),
      builder: (ctx) => SafeArea(
        child: Padding(
          padding: const EdgeInsets.symmetric(vertical: 16),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Container(
                width: 36,
                height: 4,
                decoration: BoxDecoration(
                  color: isDark ? Colors.white24 : Colors.black12,
                  borderRadius: BorderRadius.circular(2),
                ),
              ),
              const SizedBox(height: 14),
              const Text(
                'Rasm biriktirish',
                style: TextStyle(fontSize: 16, fontWeight: FontWeight.w700),
              ),
              const SizedBox(height: 12),
              ListTile(
                leading: Container(
                  padding: const EdgeInsets.all(8),
                  decoration: BoxDecoration(
                    color: const Color(0xFF6C47FF).withOpacity(0.12),
                    shape: BoxShape.circle,
                  ),
                  child: const Icon(Icons.photo_library_rounded,
                      color: Color(0xFF6C47FF), size: 22),
                ),
                title: const Text('Galereyadan tanlash',
                    style: TextStyle(fontWeight: FontWeight.w600)),
                onTap: () {
                  Navigator.of(ctx).pop();
                  _pickImage(ImageSource.gallery);
                },
              ),
              ListTile(
                leading: Container(
                  padding: const EdgeInsets.all(8),
                  decoration: BoxDecoration(
                    color: const Color(0xFF10B981).withOpacity(0.12),
                    shape: BoxShape.circle,
                  ),
                  child: const Icon(Icons.camera_alt_rounded,
                      color: Color(0xFF10B981), size: 22),
                ),
                title: const Text('Kamera orqali suratga olish',
                    style: TextStyle(fontWeight: FontWeight.w600)),
                onTap: () {
                  Navigator.of(ctx).pop();
                  _pickImage(ImageSource.camera);
                },
              ),
            ],
          ),
        ),
      ),
    );
  }

  void _clearSelectedImage() {
    setState(() {
      _selectedImage = null;
      _selectedImageBytes = null;
    });
  }

  Future<void> _sendMessage({String? quickText}) async {
    final text = (quickText ?? _textController.text).trim();
    final hasImage = _selectedImage != null && _selectedImageBytes != null;

    if (text.isEmpty && !hasImage) return;
    if (_isSending) return;

    HapticFeedback.lightImpact();
    setState(() => _isSending = true);
    if (quickText == null) _textController.clear();

    final imageToSend = _selectedImage;
    final imageBytesToSend = _selectedImageBytes;
    _clearSelectedImage();

    try {
      Response res;
      if (hasImage && imageToSend != null && imageBytesToSend != null) {
        final formData = FormData.fromMap({
          'image': MultipartFile.fromBytes(
            imageBytesToSend,
            filename: imageToSend.name.isNotEmpty ? imageToSend.name : 'support_attachment.jpg',
          ),
          if (text.isNotEmpty) 'body': text,
          if (text.isNotEmpty) 'message': text,
        });
        res = await ApiClient().dio.post(
          '/support/messages',
          data: formData,
          options: Options(contentType: 'multipart/form-data'),
        );
      } else {
        res = await ApiClient().dio.post(
          '/support/messages',
          data: {
            'message': text,
            'body': text,
          },
        );
      }

      if (res.data != null && res.data['success'] == true) {
        final newMsg = SupportMessageItem.fromJson(
            res.data['data'] as Map<String, dynamic>);
        if (mounted) {
          setState(() {
            if (!_messages.any((m) => m.id == newMsg.id)) {
              _messages.add(newMsg);
            }
          });
          _scrollToBottom();
        }
      } else {
        final err = res.data?['error']?.toString() ?? 'Xabar yuborilmadi';
        if (mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(
              content: Text(err),
              backgroundColor: Colors.redAccent,
              behavior: SnackBarBehavior.floating,
            ),
          );
        }
      }
    } on DioException catch (e) {
      debugPrint(
          '❌ [Support] HTTP ${e.response?.statusCode} | body: ${e.response?.data}');
      final serverMsg = e.response?.data is Map
          ? (e.response!.data as Map)['error']?.toString()
          : null;
      final displayMsg =
          serverMsg ?? ApiClient.getErrorMessage(e);
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(displayMsg),
            backgroundColor: Colors.redAccent,
            behavior: SnackBarBehavior.floating,
          ),
        );
      }
    } catch (e) {
      debugPrint('❌ [Support] Kutilmagan xato: $e');
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text('Xabar yuborishda xatolik yuz berdi.'),
            backgroundColor: Colors.redAccent,
            behavior: SnackBarBehavior.floating,
          ),
        );
      }
    } finally {
      if (mounted) setState(() => _isSending = false);
    }
  }

  void _openImageFullScreen(BuildContext context, String imageUrl) {
    Navigator.of(context).push(
      MaterialPageRoute(
        fullscreenDialog: true,
        builder: (ctx) => Scaffold(
          backgroundColor: Colors.black,
          appBar: AppBar(
            backgroundColor: Colors.black,
            elevation: 0,
            leading: IconButton(
              icon: const Icon(Icons.close_rounded, color: Colors.white, size: 24),
              onPressed: () => Navigator.of(ctx).pop(),
            ),
          ),
          body: Center(
            child: InteractiveViewer(
              panEnabled: true,
              minScale: 0.5,
              maxScale: 4.0,
              child: Image.network(
                imageUrl,
                fit: BoxFit.contain,
                errorBuilder: (_, __, ___) => const Icon(
                  Icons.broken_image_rounded,
                  color: Colors.white54,
                  size: 48,
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }

  TextStyle _nunito(
    double size, {
    FontWeight weight = FontWeight.w600,
    Color? color,
    double? height,
    double? letterSpacing,
  }) {
    return GoogleFonts.nunito(
      fontSize: size,
      fontWeight: weight,
      color: color,
      height: height,
      letterSpacing: letterSpacing,
    );
  }

  String _datePillLabel(DateTime dt) {
    final now = DateTime.now();
    final dOnly = DateTime(dt.year, dt.month, dt.day);
    final today = DateTime(now.year, now.month, now.day);
    final diff = today.difference(dOnly).inDays;
    if (diff == 0) return 'Bugun';
    if (diff == 1) return 'Kecha';
    return '${dt.day.toString().padLeft(2, '0')}.${dt.month.toString().padLeft(2, '0')}.${dt.year}';
  }

  @override
  Widget build(BuildContext context) {
    final isDark = Theme.of(context).brightness == Brightness.dark;
    final student = ref.watch(studentProvider).student;
    final bgColor = isDark ? const Color(0xFF100E24) : _bgLight;
    final cardBg = isDark ? const Color(0xFF1C1838) : Colors.white;
    final textPrimary = isDark ? const Color(0xFFEEF0FF) : _textDark;
    final textSecondary =
        isDark ? const Color(0xFFA9A4CF) : const Color(0xFF6B658E);

    return Scaffold(
      backgroundColor: bgColor,
      resizeToAvoidBottomInset: true,
      body: Stack(
        children: [
          Positioned.fill(
            child: RepaintBoundary(
              child: CustomPaint(
                painter: _SupportDotGridPainter(
                  dotColor: _primaryColor.withOpacity(isDark ? 0.14 : 0.085),
                ),
              ),
            ),
          ),
          Column(
            children: [
              // Animated Gradient Header (drops from top, 500ms easeOutCubic)
              SlideTransition(
                position: Tween<Offset>(
                  begin: const Offset(0, -0.35),
                  end: Offset.zero,
                ).animate(
                  CurvedAnimation(
                    parent: _headerAnimController,
                    curve: Curves.easeOutCubic,
                  ),
                ),
                child: FadeTransition(
                  opacity: CurvedAnimation(
                    parent: _headerAnimController,
                    curve: Curves.easeOut,
                  ),
                  child: _buildSupportHeader(student),
                ),
              ),

              // Message Stream
              Expanded(
                child: _buildBodyStream(isDark, textPrimary, textSecondary),
              ),

              // Selected image banner
              if (_selectedImageBytes != null)
                _buildAttachmentPreview(isDark, textPrimary, textSecondary),

              // Quick Reply Chips + Bottom Composer
              _buildQuickRepliesRow(isDark, textPrimary),
              _buildBottomComposer(isDark, cardBg, textPrimary, textSecondary),
            ],
          ),
        ],
      ),
    );
  }

  Widget _buildSupportHeader(dynamic student) {
    final topPad = MediaQuery.paddingOf(context).top;
    return Container(
      width: double.infinity,
      clipBehavior: Clip.antiAlias,
      decoration: BoxDecoration(
        gradient: const LinearGradient(
          colors: [_gradStart, _primaryColor, _gradEnd],
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
        ),
        borderRadius: const BorderRadius.vertical(bottom: Radius.circular(32)),
        boxShadow: [
          BoxShadow(
            color: _primaryColor.withOpacity(0.28),
            blurRadius: 20,
            offset: const Offset(0, 8),
          ),
        ],
      ),
      child: Stack(
        children: [
          Positioned(
            right: -32,
            top: -18,
            child: RepaintBoundary(
              child: AnimatedBuilder(
                animation: _ringsAnimController,
                builder: (_, child) => Transform.rotate(
                  angle: _ringsAnimController.value * 2 * math.pi,
                  child: child,
                ),
                child: CustomPaint(
                  size: const Size(156, 156),
                  painter: _HeaderRingsPainter(),
                ),
              ),
            ),
          ),
          Padding(
            padding: EdgeInsets.fromLTRB(14, topPad + 12, 16, 18),
            child: Row(
              children: [
                _TapScaleButton(
                  onTap: () => context.pop(),
                  reduceMotion: _reduceMotion,
                  minSize: 44,
                  child: Container(
                    width: 44,
                    height: 44,
                    decoration: BoxDecoration(
                      color: Colors.white.withOpacity(0.16),
                      borderRadius: BorderRadius.circular(14),
                      border: Border.all(color: Colors.white.withOpacity(0.22)),
                    ),
                    child: const Icon(
                      Icons.arrow_back_ios_new_rounded,
                      color: Colors.white,
                      size: 18,
                    ),
                  ),
                ),
                const SizedBox(width: 12),
                Stack(
                  clipBehavior: Clip.none,
                  children: [
                    Container(
                      width: 46,
                      height: 46,
                      decoration: BoxDecoration(
                        color: Colors.white,
                        borderRadius: BorderRadius.circular(15),
                        boxShadow: [
                          BoxShadow(
                            color: Colors.black.withOpacity(0.16),
                            blurRadius: 10,
                            offset: const Offset(0, 4),
                          ),
                        ],
                      ),
                      child: const Icon(
                        Icons.headset_mic_rounded,
                        color: _primaryColor,
                        size: 24,
                      ),
                    ),
                    Positioned(
                      right: -3,
                      bottom: -3,
                      child: _buildPulsingOnlineDot(size: 13),
                    ),
                  ],
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Row(
                        children: [
                          Flexible(
                            child: Text(
                              'MathCity Support',
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: _nunito(
                                17,
                                weight: FontWeight.w800,
                                color: Colors.white,
                              ),
                            ),
                          ),
                          if (student?.isMax == true) ...[
                            const SizedBox(width: 6),
                            Container(
                              padding: const EdgeInsets.symmetric(
                                  horizontal: 7, vertical: 2),
                              decoration: BoxDecoration(
                                gradient: const LinearGradient(
                                  colors: [
                                    Color(0xFFFFD147),
                                    Color(0xFFF59E0B),
                                  ],
                                ),
                                borderRadius: BorderRadius.circular(8),
                              ),
                              child: Text(
                                'MAX',
                                style: _nunito(
                                  10,
                                  weight: FontWeight.w900,
                                  color: Colors.black,
                                ),
                              ),
                            ),
                          ] else if (student?.isPro == true) ...[
                            const SizedBox(width: 6),
                            Container(
                              padding: const EdgeInsets.symmetric(
                                  horizontal: 7, vertical: 2),
                              decoration: BoxDecoration(
                                color: Colors.white.withOpacity(0.22),
                                borderRadius: BorderRadius.circular(8),
                              ),
                              child: Text(
                                'PRO',
                                style: _nunito(
                                  10,
                                  weight: FontWeight.w900,
                                  color: Colors.white,
                                ),
                              ),
                            ),
                          ],
                        ],
                      ),
                      const SizedBox(height: 3),
                      Row(
                        children: [
                          _buildPulsingOnlineDot(size: 8),
                          const SizedBox(width: 6),
                          Flexible(
                            child: Text(
                              _isConnected
                                  ? 'Admin onlayn'
                                  : 'Qayta ulanmoqda...',
                              maxLines: 1,
                              overflow: TextOverflow.ellipsis,
                              style: _nunito(
                                12.5,
                                weight: FontWeight.w700,
                                color: Colors.white.withOpacity(0.92),
                              ),
                            ),
                          ),
                        ],
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildPulsingOnlineDot({required double size}) {
    final dotColor = _isConnected ? _onlineGreen : const Color(0xFFFFC01F);
    if (_reduceMotion || _isTestEnv || !_isConnected) {
      return Container(
        width: size,
        height: size,
        decoration: BoxDecoration(
          color: dotColor,
          shape: BoxShape.circle,
          border: size > 10 ? Border.all(color: _primaryColor, width: 2) : null,
        ),
      );
    }
    return AnimatedBuilder(
      animation: _pulseAnimController,
      builder: (_, __) {
        final t = _pulseAnimController.value;
        final halo = 1.0 + math.sin(t * math.pi) * 0.45;
        return Stack(
          alignment: Alignment.center,
          children: [
            Transform.scale(
              scale: halo,
              child: Container(
                width: size,
                height: size,
                decoration: BoxDecoration(
                  color: dotColor.withOpacity(0.35 * (1.0 - t * 0.7)),
                  shape: BoxShape.circle,
                ),
              ),
            ),
            Container(
              width: size,
              height: size,
              decoration: BoxDecoration(
                color: dotColor,
                shape: BoxShape.circle,
                border:
                    size > 10 ? Border.all(color: _primaryColor, width: 2) : null,
              ),
            ),
          ],
        );
      },
    );
  }

  Widget _buildBodyStream(
      bool isDark, Color textPrimary, Color textSecondary) {
    if (_isLoading) {
      return const Center(
        child: CircularProgressIndicator(
          color: _primaryColor,
          strokeWidth: 2.5,
        ),
      );
    }
    if (_errorMessage != null) {
      return Center(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Icon(Icons.wifi_off_rounded, size: 48, color: textSecondary),
              const SizedBox(height: 12),
              Text(
                _errorMessage!,
                textAlign: TextAlign.center,
                style: _nunito(13.5, weight: FontWeight.w600, color: textSecondary),
              ),
              const SizedBox(height: 16),
              _TapScaleButton(
                onTap: _loadMessages,
                reduceMotion: _reduceMotion,
                minSize: 44,
                child: Container(
                  padding:
                      const EdgeInsets.symmetric(horizontal: 20, vertical: 12),
                  decoration: BoxDecoration(
                    gradient: const LinearGradient(
                      colors: [_primaryColor, _gradEnd],
                    ),
                    borderRadius: BorderRadius.circular(14),
                  ),
                  child: Text(
                    'Qayta urinish',
                    style: _nunito(13.5,
                        weight: FontWeight.w800, color: Colors.white),
                  ),
                ),
              ),
            ],
          ),
        ),
      );
    }
    if (_messages.isEmpty && !_isAdminTyping) {
      return Center(
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(24),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Container(
                width: 68,
                height: 68,
                decoration: BoxDecoration(
                  color: _primaryColor.withOpacity(0.12),
                  shape: BoxShape.circle,
                ),
                child: const Icon(
                  Icons.headset_mic_rounded,
                  color: _primaryColor,
                  size: 32,
                ),
              ),
              const SizedBox(height: 16),
              Text(
                'MathCity Support xizmatiga xush kelibsiz!',
                textAlign: TextAlign.center,
                style: _nunito(16.5, weight: FontWeight.w800, color: textPrimary),
              ),
              const SizedBox(height: 8),
              Text(
                'Savollaringiz yoki texnik muammolar bo‘yicha yozing — adminlarimiz tezkor javob berishadi.',
                textAlign: TextAlign.center,
                style: _nunito(13,
                    weight: FontWeight.w600,
                    color: textSecondary,
                    height: 1.4),
              ),
            ],
          ),
        ),
      );
    }

    final itemCount = _messages.length + (_isAdminTyping ? 1 : 0);
    return ListView.builder(
      controller: _scrollController,
      padding: const EdgeInsets.fromLTRB(16, 14, 16, 8),
      itemCount: itemCount,
      itemBuilder: (context, index) {
        if (_isAdminTyping && index == _messages.length) {
          return _TypingDotsBubble(
            animation: _typingAnimController,
            isDark: isDark,
            reduceMotion: _reduceMotion || _isTestEnv,
          );
        }

        final msg = _messages[index];
        final prevMsg = index > 0 ? _messages[index - 1] : null;
        final msgDay = DateTime(
            msg.createdAt.year, msg.createdAt.month, msg.createdAt.day);
        final prevDay = prevMsg == null
            ? null
            : DateTime(prevMsg.createdAt.year, prevMsg.createdAt.month,
                prevMsg.createdAt.day);
        final showDatePill = prevDay == null || msgDay != prevDay;

        final animateThis =
            !_reduceMotion && !_isTestEnv && _animatedMsgIds.add(msg.id);
        final staggerMs = math.min(index, 6) * 160;

        final bubble = Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            if (showDatePill)
              Center(
                child: Container(
                  margin: const EdgeInsets.only(top: 2, bottom: 12),
                  padding:
                      const EdgeInsets.symmetric(horizontal: 14, vertical: 5),
                  decoration: BoxDecoration(
                    color: isDark
                        ? const Color(0xFF231F44)
                        : const Color(0xFFE6E3F6),
                    borderRadius: BorderRadius.circular(999),
                  ),
                  child: Text(
                    _datePillLabel(msg.createdAt),
                    style: _nunito(
                      11.5,
                      weight: FontWeight.w700,
                      color: isDark
                          ? const Color(0xFFD7D3F5)
                          : const Color(0xFF564E8A),
                    ),
                  ),
                ),
              ),
            _buildMessageBubble(msg, isDark, textPrimary),
          ],
        );

        if (!animateThis) return bubble;
        return _AnimatedMessageEntrance(
          key: ValueKey('anim_${msg.id}'),
          delayMs: staggerMs,
          child: bubble,
        );
      },
    );
  }

  Widget _buildAttachmentPreview(
      bool isDark, Color textPrimary, Color textSecondary) {
    return Container(
      margin: const EdgeInsets.fromLTRB(14, 0, 14, 6),
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
      decoration: BoxDecoration(
        color: isDark ? const Color(0xFF221E42) : Colors.white,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: _primaryColor.withOpacity(0.22)),
      ),
      child: Row(
        children: [
          ClipRRect(
            borderRadius: BorderRadius.circular(10),
            child: Image.memory(
              _selectedImageBytes!,
              width: 44,
              height: 44,
              fit: BoxFit.cover,
            ),
          ),
          const SizedBox(width: 10),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  'Rasm biriktirildi',
                  style: _nunito(12.5,
                      weight: FontWeight.w800, color: textPrimary),
                ),
                Text(
                  _selectedImage?.name ?? 'image.jpg',
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: _nunito(11, weight: FontWeight.w600, color: textSecondary),
                ),
              ],
            ),
          ),
          _TapScaleButton(
            onTap: _clearSelectedImage,
            reduceMotion: _reduceMotion,
            minSize: 44,
            child: const Icon(Icons.close_rounded, size: 20),
          ),
        ],
      ),
    );
  }

  Widget _buildQuickRepliesRow(bool isDark, Color textPrimary) {
    return SingleChildScrollView(
      scrollDirection: Axis.horizontal,
      padding: const EdgeInsets.fromLTRB(14, 4, 14, 8),
      child: Row(
        children: _quickPrompts.map((prompt) {
          return Padding(
            padding: const EdgeInsets.only(right: 8),
            child: _TapScaleButton(
              onTap: _isSending ? null : () => _sendMessage(quickText: prompt),
              reduceMotion: _reduceMotion,
              minSize: 44,
              child: Container(
                constraints: const BoxConstraints(minHeight: 44),
                padding:
                    const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
                decoration: BoxDecoration(
                  color: isDark ? const Color(0xFF1E1A3D) : Colors.white,
                  borderRadius: BorderRadius.circular(999),
                  border: Border.all(
                    color: _primaryColor.withOpacity(isDark ? 0.35 : 0.18),
                  ),
                  boxShadow: [
                    BoxShadow(
                      color: _primaryColor.withOpacity(0.06),
                      blurRadius: 10,
                      offset: const Offset(0, 3),
                    ),
                  ],
                ),
                alignment: Alignment.center,
                child: Text(
                  prompt,
                  style: _nunito(
                    13,
                    weight: FontWeight.w800,
                    color: isDark ? Colors.white : _primaryColor,
                  ),
                ),
              ),
            ),
          );
        }).toList(),
      ),
    );
  }

  Widget _buildBottomComposer(
      bool isDark, Color cardBg, Color textPrimary, Color textSecondary) {
    return Container(
      padding: EdgeInsets.fromLTRB(
        12,
        10,
        12,
        10 + MediaQuery.paddingOf(context).bottom,
      ),
      decoration: BoxDecoration(
        color: cardBg,
        borderRadius: const BorderRadius.vertical(top: Radius.circular(24)),
        boxShadow: [
          BoxShadow(
            color: _primaryColor.withOpacity(isDark ? 0.2 : 0.08),
            blurRadius: 20,
            offset: const Offset(0, -6),
          ),
        ],
      ),
      child: Row(
        children: [
          _TapScaleButton(
            onTap: _showImagePickerSheet,
            reduceMotion: _reduceMotion,
            minSize: 44,
            child: Container(
              width: 44,
              height: 44,
              decoration: BoxDecoration(
                color: isDark
                    ? const Color(0xFF28234C)
                    : const Color(0xFFF1EFFB),
                shape: BoxShape.circle,
              ),
              child: const Icon(
                Icons.add_photo_alternate_outlined,
                color: _primaryColor,
                size: 22,
              ),
            ),
          ),
          const SizedBox(width: 8),
          Expanded(
            child: AnimatedContainer(
              duration: _reduceMotion
                  ? Duration.zero
                  : const Duration(milliseconds: 180),
              decoration: BoxDecoration(
                color: isDark
                    ? const Color(0xFF28234C)
                    : const Color(0xFFF4F3FB),
                borderRadius: BorderRadius.circular(24),
                border: Border.all(
                  color: _isInputFocused
                      ? _primaryColor
                      : _primaryColor.withOpacity(isDark ? 0.22 : 0.10),
                  width: _isInputFocused ? 1.5 : 1,
                ),
                boxShadow: _isInputFocused
                    ? [
                        BoxShadow(
                          color: _primaryColor.withOpacity(0.24),
                          blurRadius: 12,
                          spreadRadius: 1,
                        ),
                      ]
                    : null,
              ),
              padding: const EdgeInsets.symmetric(horizontal: 16),
              child: TextField(
                controller: _textController,
                focusNode: _inputFocusNode,
                style: _nunito(13.5, weight: FontWeight.w600, color: textPrimary),
                textInputAction: TextInputAction.send,
                onSubmitted: (_) => _sendMessage(),
                decoration: InputDecoration(
                  hintText: _selectedImage != null
                      ? 'Rasmga izoh yozing...'
                      : 'Xabaringizni yozing...',
                  hintStyle: _nunito(13.5,
                      weight: FontWeight.w600, color: textSecondary),
                  border: InputBorder.none,
                  isDense: true,
                  contentPadding: const EdgeInsets.symmetric(vertical: 12),
                ),
              ),
            ),
          ),
          const SizedBox(width: 8),
          _TapScaleButton(
            onTap: _isSending ? null : () => _sendMessage(),
            reduceMotion: _reduceMotion,
            minSize: 46,
            child: Container(
              width: 46,
              height: 46,
              decoration: BoxDecoration(
                gradient: const LinearGradient(
                  colors: [_primaryColor, _gradEnd],
                  begin: Alignment.topLeft,
                  end: Alignment.bottomRight,
                ),
                shape: BoxShape.circle,
                boxShadow: [
                  BoxShadow(
                    color: _primaryColor.withOpacity(0.36),
                    blurRadius: 12,
                    offset: const Offset(0, 4),
                  ),
                ],
              ),
              child: Center(
                child: _isSending
                    ? const SizedBox(
                        width: 18,
                        height: 18,
                        child: CircularProgressIndicator(
                          color: Colors.white,
                          strokeWidth: 2.2,
                        ),
                      )
                    : const Icon(
                        Icons.send_rounded,
                        color: Colors.white,
                        size: 20,
                      ),
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildMessageBubble(
      SupportMessageItem msg, bool isDark, Color textPrimary) {
    final isAdmin = msg.isAdmin;
    final isSystem = msg.type == 'system' || msg.senderType == 'SYSTEM';
    final timeStr =
        '${msg.createdAt.hour.toString().padLeft(2, '0')}:${msg.createdAt.minute.toString().padLeft(2, '0')}';
    final hasImg = msg.hasAttachment && msg.fullAttachmentUrl != null;

    if (isSystem) {
      return Center(
        child: Container(
          margin: const EdgeInsets.only(bottom: 12),
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
          constraints: BoxConstraints(
            maxWidth: MediaQuery.of(context).size.width * 0.86,
          ),
          decoration: BoxDecoration(
            color: isDark ? const Color(0xFF2B2416) : const Color(0xFFFFFBEB),
            borderRadius: BorderRadius.circular(18),
            border: Border.all(
              color: const Color(0xFFF59E0B).withOpacity(0.45),
            ),
          ),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(
                msg.text,
                textAlign: TextAlign.center,
                style: _nunito(
                  13,
                  weight: FontWeight.w700,
                  color: isDark
                      ? const Color(0xFFFDE68A)
                      : const Color(0xFF92400E),
                  height: 1.35,
                ),
              ),
              const SizedBox(height: 3),
              Text(
                timeStr,
                style: _nunito(
                  10,
                  weight: FontWeight.w600,
                  color: isDark ? Colors.white54 : const Color(0xFFB45309),
                ),
              ),
            ],
          ),
        ),
      );
    }

    return Align(
      alignment: isAdmin ? Alignment.centerLeft : Alignment.centerRight,
      child: Container(
        margin: const EdgeInsets.only(bottom: 12),
        constraints: BoxConstraints(
          maxWidth: MediaQuery.of(context).size.width * 0.78,
        ),
        padding: const EdgeInsets.fromLTRB(14, 10, 14, 9),
        decoration: BoxDecoration(
          color: isAdmin
              ? (isDark ? const Color(0xFF1E1A3B) : Colors.white)
              : null,
          gradient: isAdmin
              ? null
              : const LinearGradient(
                  colors: [_primaryColor, _gradEnd],
                  begin: Alignment.topLeft,
                  end: Alignment.bottomRight,
                ),
          borderRadius: BorderRadius.only(
            topLeft: const Radius.circular(20),
            topRight: const Radius.circular(20),
            bottomLeft: Radius.circular(isAdmin ? 6 : 20),
            bottomRight: Radius.circular(isAdmin ? 20 : 6),
          ),
          border: isAdmin
              ? Border.all(
                  color: isDark
                      ? Colors.white.withOpacity(0.08)
                      : _primaryColor.withOpacity(0.08),
                )
              : null,
          boxShadow: [
            BoxShadow(
              color: isAdmin
                  ? const Color(0xFF1C1648).withOpacity(isDark ? 0.25 : 0.06)
                  : _primaryColor.withOpacity(0.24),
              blurRadius: 12,
              offset: const Offset(0, 4),
            ),
          ],
        ),
        child: Column(
          crossAxisAlignment:
              isAdmin ? CrossAxisAlignment.start : CrossAxisAlignment.end,
          children: [
            if (isAdmin) ...[
              Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Container(
                    padding:
                        const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
                    decoration: BoxDecoration(
                      color: _primaryColor.withOpacity(isDark ? 0.28 : 0.12),
                      borderRadius: BorderRadius.circular(8),
                    ),
                    child: Text(
                      'ADMIN',
                      style: _nunito(
                        9.5,
                        weight: FontWeight.w900,
                        color: isDark ? const Color(0xFFBDB4FF) : _primaryColor,
                        letterSpacing: 0.4,
                      ),
                    ),
                  ),
                  const SizedBox(width: 6),
                  Flexible(
                    child: Text(
                      'MathCity Support',
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: _nunito(
                        11.5,
                        weight: FontWeight.w800,
                        color: textPrimary,
                      ),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 6),
            ],

            if (hasImg)
              Padding(
                padding: EdgeInsets.only(bottom: msg.text.isNotEmpty ? 8 : 2),
                child: GestureDetector(
                  onTap: () => _openImageFullScreen(context, msg.fullAttachmentUrl!),
                  child: ClipRRect(
                    borderRadius: BorderRadius.circular(14),
                    child: ConstrainedBox(
                      constraints: const BoxConstraints(
                        maxHeight: 220,
                        maxWidth: 250,
                      ),
                      child: Image.network(
                        msg.fullAttachmentUrl!,
                        fit: BoxFit.cover,
                        loadingBuilder: (ctx, child, progress) {
                          if (progress == null) return child;
                          return Container(
                            height: 140,
                            width: 200,
                            color: Colors.black12,
                            child: const Center(
                              child: CircularProgressIndicator(
                                strokeWidth: 2,
                                color: _primaryColor,
                              ),
                            ),
                          );
                        },
                        errorBuilder: (ctx, err, stack) {
                          return Container(
                            height: 100,
                            width: 180,
                            color: Colors.black12,
                            child: Center(
                              child: Column(
                                mainAxisSize: MainAxisSize.min,
                                children: [
                                  const Icon(Icons.broken_image_rounded,
                                      color: Colors.grey, size: 24),
                                  const SizedBox(height: 4),
                                  Text(
                                    'Rasmni ochib bo‘lmadi',
                                    style: _nunito(10.5,
                                        weight: FontWeight.w600,
                                        color: Colors.grey),
                                  ),
                                ],
                              ),
                            ),
                          );
                        },
                      ),
                    ),
                  ),
                ),
              ),

            if (msg.text.isNotEmpty)
              Text(
                msg.text,
                style: _nunito(
                  14,
                  weight: FontWeight.w600,
                  color: isAdmin ? textPrimary : Colors.white,
                  height: 1.38,
                ),
              ),

            const SizedBox(height: 4),
            Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Text(
                  timeStr,
                  style: _nunito(
                    10.5,
                    weight: FontWeight.w600,
                    color: isAdmin
                        ? (isDark
                            ? const Color(0xFFA9A4CF)
                            : const Color(0xFF8C86AD))
                        : Colors.white.withOpacity(0.82),
                  ),
                ),
                if (!isAdmin) ...[
                  const SizedBox(width: 4),
                  Icon(
                    msg.status == 'READ'
                        ? Icons.done_all_rounded
                        : Icons.done_rounded,
                    size: 14,
                    color: msg.status == 'READ'
                        ? const Color(0xFFFFD66B)
                        : Colors.white.withOpacity(0.85),
                  ),
                ],
              ],
            ),
          ],
        ),
      ),
    );
  }
}

class _SupportDotGridPainter extends CustomPainter {
  final Color dotColor;
  const _SupportDotGridPainter({required this.dotColor});

  @override
  void paint(Canvas canvas, Size size) {
    final paint = Paint()..color = dotColor;
    const step = 20.0;
    for (double y = 10; y < size.height; y += step) {
      for (double x = 10; x < size.width; x += step) {
        canvas.drawCircle(Offset(x, y), 1.25, paint);
      }
    }
  }

  @override
  bool shouldRepaint(covariant _SupportDotGridPainter oldDelegate) =>
      oldDelegate.dotColor != dotColor;
}

class _HeaderRingsPainter extends CustomPainter {
  @override
  void paint(Canvas canvas, Size size) {
    final center = Offset(size.width / 2, size.height / 2);
    final paint = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = 1.6;
    for (final r in [34.0, 52.0, 70.0]) {
      paint.color = Colors.white.withOpacity(0.14);
      canvas.drawArc(
        Rect.fromCircle(center: center, radius: r),
        0.2,
        math.pi * 1.45,
        false,
        paint,
      );
    }
  }

  @override
  bool shouldRepaint(covariant CustomPainter oldDelegate) => false;
}

class _TapScaleButton extends StatefulWidget {
  final VoidCallback? onTap;
  final Widget child;
  final bool reduceMotion;
  final double minSize;

  const _TapScaleButton({
    required this.onTap,
    required this.child,
    this.reduceMotion = false,
    this.minSize = 44,
  });

  @override
  State<_TapScaleButton> createState() => _TapScaleButtonState();
}

class _TapScaleButtonState extends State<_TapScaleButton> {
  bool _pressed = false;

  @override
  Widget build(BuildContext context) {
    return GestureDetector(
      behavior: HitTestBehavior.opaque,
      onTapDown: widget.onTap == null ? null : (_) => setState(() => _pressed = true),
      onTapUp: widget.onTap == null ? null : (_) => setState(() => _pressed = false),
      onTapCancel: () {
        if (_pressed) setState(() => _pressed = false);
      },
      onTap: widget.onTap,
      child: ConstrainedBox(
        constraints: BoxConstraints(
          minWidth: widget.minSize,
          minHeight: widget.minSize,
        ),
        child: AnimatedScale(
          scale: (_pressed && !widget.reduceMotion) ? 0.92 : 1.0,
          duration: widget.reduceMotion
              ? Duration.zero
              : const Duration(milliseconds: 110),
          curve: Curves.easeOutCubic,
          child: widget.child,
        ),
      ),
    );
  }
}

class _AnimatedMessageEntrance extends StatefulWidget {
  final Widget child;
  final int delayMs;

  const _AnimatedMessageEntrance({
    super.key,
    required this.child,
    this.delayMs = 0,
  });

  @override
  State<_AnimatedMessageEntrance> createState() =>
      _AnimatedMessageEntranceState();
}

class _AnimatedMessageEntranceState extends State<_AnimatedMessageEntrance>
    with SingleTickerProviderStateMixin {
  late final AnimationController _ctrl;
  Timer? _delayTimer;

  @override
  void initState() {
    super.initState();
    _ctrl = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 360),
    );
    if (widget.delayMs <= 0) {
      _ctrl.forward();
    } else {
      _delayTimer = Timer(Duration(milliseconds: widget.delayMs), () {
        if (mounted) _ctrl.forward();
      });
    }
  }

  @override
  void dispose() {
    _delayTimer?.cancel();
    _ctrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return AnimatedBuilder(
      animation: _ctrl,
      builder: (_, child) {
        final v = Curves.easeOutBack.transform(_ctrl.value.clamp(0.0, 1.0));
        return Opacity(
          opacity: _ctrl.value.clamp(0.0, 1.0),
          child: Transform.translate(
            offset: Offset(0, (1.0 - v) * 20),
            child: child,
          ),
        );
      },
      child: widget.child,
    );
  }
}

class _TypingDotsBubble extends StatelessWidget {
  final AnimationController animation;
  final bool isDark;
  final bool reduceMotion;

  const _TypingDotsBubble({
    required this.animation,
    required this.isDark,
    required this.reduceMotion,
  });

  @override
  Widget build(BuildContext context) {
    return Align(
      alignment: Alignment.centerLeft,
      child: Container(
        margin: const EdgeInsets.only(bottom: 12),
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 11),
        decoration: BoxDecoration(
          color: isDark ? const Color(0xFF1E1A3B) : Colors.white,
          borderRadius: BorderRadius.circular(20),
          boxShadow: [
            BoxShadow(
              color: const Color(0xFF1C1648).withOpacity(0.07),
              blurRadius: 10,
              offset: const Offset(0, 3),
            ),
          ],
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: List.generate(3, (i) {
            if (reduceMotion) {
              return Container(
                width: 7,
                height: 7,
                margin: EdgeInsets.only(right: i < 2 ? 5 : 0),
                decoration: BoxDecoration(
                  color: const Color(0xFF4C2FD1).withOpacity(0.65),
                  shape: BoxShape.circle,
                ),
              );
            }
            return AnimatedBuilder(
              animation: animation,
              builder: (_, __) {
                final phase = ((animation.value + i * 0.22) % 1.0);
                final lift = math.sin(phase * math.pi * 2);
                final dy = lift > 0 ? -lift * 4.0 : 0.0;
                return Transform.translate(
                  offset: Offset(0, dy),
                  child: Container(
                    width: 7,
                    height: 7,
                    margin: EdgeInsets.only(right: i < 2 ? 5 : 0),
                    decoration: BoxDecoration(
                      color: const Color(0xFF4C2FD1)
                          .withOpacity(0.45 + (lift > 0 ? lift * 0.55 : 0)),
                      shape: BoxShape.circle,
                    ),
                  ),
                );
              },
            );
          }),
        ),
      ),
    );
  }
}
