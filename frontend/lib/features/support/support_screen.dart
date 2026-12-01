import 'dart:async';
import 'dart:convert';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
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
      status: (json['status']?.toString() ?? 'SENT').toUpperCase(),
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

class _SupportScreenState extends ConsumerState<SupportScreen> {
  final TextEditingController _textController = TextEditingController();
  final ScrollController _scrollController = ScrollController();
  final List<SupportMessageItem> _messages = [];

  WebSocketChannel? _wsChannel;
  StreamSubscription? _wsSubscription;
  Timer? _wsRetryTimer;
  Timer? _pollTimer;
  int _wsRetryDelaySec = 2;
  bool _isLoading = true;
  bool _isSending = false;
  bool _isConnected = false;
  String? _errorMessage;

  XFile? _selectedImage;
  Uint8List? _selectedImageBytes;
  SupportUnreadNotifier? _unreadNotifier;

  final List<String> _quickPrompts = [
    '💳 To‘lov bo‘yicha savol',
    '💎 Pro / Max tariflari haqida',
    '🛠 Texnik muammo yoki xatolik',
    '💡 Taklif va fikrlar',
  ];

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _unreadNotifier = ref.read(supportUnreadProvider.notifier);
  }

  @override
  void initState() {
    super.initState();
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

  @override
  void dispose() {
    Future.microtask(() => _unreadNotifier?.setScreenActive(false));
    _pollTimer?.cancel();
    _pollTimer = null;
    _disconnectWebSocket();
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
                  final existingIdx = _messages.indexWhere((m) => m.id == newMsg.id);
                  if (existingIdx >= 0) {
                    _messages[existingIdx] = newMsg;
                  } else {
                    _messages.add(newMsg);
                  }
                });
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
            } else if (type == 'messages_read' || type == 'support:messages_read') {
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
            } else if (type == 'user_updated' || type == 'plan_granted') {
              // Real-time plan or coin grant pushed by Admin!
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

  @override
  Widget build(BuildContext context) {
    final isDark = Theme.of(context).brightness == Brightness.dark;
    final student = ref.watch(studentProvider).student;
    final bgColor = isDark ? const Color(0xFF14151F) : const Color(0xFFF8F7FF);
    final cardBg = isDark ? const Color(0xFF1E1F2B) : Colors.white;
    final textPrimary = isDark ? Colors.white : const Color(0xFF1E1452);
    final textSecondary =
        isDark ? const Color(0xFFA9A4CF) : const Color(0xFF757095);

    return Scaffold(
      backgroundColor: bgColor,
      appBar: AppBar(
        backgroundColor: cardBg,
        elevation: 0.5,
        leading: IconButton(
          icon: Icon(Icons.arrow_back_ios_new_rounded,
              color: textPrimary, size: 20),
          onPressed: () => context.pop(),
        ),
        title: Row(
          children: [
            Container(
              width: 38,
              height: 38,
              decoration: BoxDecoration(
                gradient: const LinearGradient(
                  colors: [Color(0xFF6C47FF), Color(0xFF9E7BFF)],
                  begin: Alignment.topLeft,
                  end: Alignment.bottomRight,
                ),
                borderRadius: BorderRadius.circular(12),
              ),
              child: const Icon(
                Icons.support_agent_rounded,
                color: Colors.white,
                size: 22,
              ),
            ),
            const SizedBox(width: 10),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Flexible(
                        child: Text(
                          'Support Chat',
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(
                            color: textPrimary,
                            fontSize: 15,
                            fontWeight: FontWeight.w800,
                          ),
                        ),
                      ),
                      if (student?.isMax == true) ...[
                        const SizedBox(width: 6),
                        Container(
                          padding: const EdgeInsets.symmetric(
                              horizontal: 5, vertical: 1.5),
                          decoration: BoxDecoration(
                            gradient: const LinearGradient(
                              colors: [Color(0xFFFFB800), Color(0xFFFF8A00)],
                            ),
                            borderRadius: BorderRadius.circular(4),
                          ),
                          child: const Text(
                            'MAX',
                            style: TextStyle(
                              color: Colors.black,
                              fontSize: 9,
                              fontWeight: FontWeight.w900,
                            ),
                          ),
                        ),
                      ] else if (student?.isPro == true) ...[
                        const SizedBox(width: 6),
                        Container(
                          padding: const EdgeInsets.symmetric(
                              horizontal: 5, vertical: 1.5),
                          decoration: BoxDecoration(
                            color: const Color(0xFF6C47FF),
                            borderRadius: BorderRadius.circular(4),
                          ),
                          child: const Text(
                            'PRO',
                            style: TextStyle(
                              color: Colors.white,
                              fontSize: 9,
                              fontWeight: FontWeight.w900,
                            ),
                          ),
                        ),
                      ],
                    ],
                  ),
                  Row(
                    children: [
                      Container(
                        width: 7,
                        height: 7,
                        decoration: BoxDecoration(
                          color: _isConnected
                              ? const Color(0xFF10B981)
                              : Colors.amber,
                          shape: BoxShape.circle,
                        ),
                      ),
                      const SizedBox(width: 5),
                      Flexible(
                        child: Text(
                          _isConnected ? 'Admin onlayn' : 'Qayta ulanmoqda (5s yangilanish)...',
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(
                            color: textSecondary,
                            fontSize: 11,
                            fontWeight: FontWeight.w500,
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
      body: SafeArea(
        child: Column(
          children: [
            // Messages List
            Expanded(
              child: _isLoading
                  ? const Center(
                      child: CircularProgressIndicator(
                        color: Color(0xFF6C47FF),
                        strokeWidth: 2.5,
                      ),
                    )
                  : _errorMessage != null
                      ? Center(
                          child: Padding(
                            padding: const EdgeInsets.all(24),
                            child: Column(
                              mainAxisSize: MainAxisSize.min,
                              children: [
                                Icon(Icons.wifi_off_rounded,
                                    size: 48, color: textSecondary),
                                const SizedBox(height: 12),
                                Text(
                                  _errorMessage!,
                                  textAlign: TextAlign.center,
                                  style: TextStyle(
                                      color: textSecondary, fontSize: 13),
                                ),
                                const SizedBox(height: 14),
                                ElevatedButton(
                                  onPressed: _loadMessages,
                                  style: ElevatedButton.styleFrom(
                                    backgroundColor: const Color(0xFF6C47FF),
                                    foregroundColor: Colors.white,
                                    shape: RoundedRectangleBorder(
                                      borderRadius: BorderRadius.circular(12),
                                    ),
                                  ),
                                  child: const Text('Qayta urinish'),
                                ),
                              ],
                            ),
                          ),
                        )
                      : _messages.isEmpty
                          ? Center(
                              child: SingleChildScrollView(
                                padding: const EdgeInsets.all(24),
                                child: Column(
                                  mainAxisSize: MainAxisSize.min,
                                  children: [
                                    Container(
                                      width: 64,
                                      height: 64,
                                      decoration: BoxDecoration(
                                        color: const Color(0xFF6C47FF)
                                            .withOpacity(0.12),
                                        shape: BoxShape.circle,
                                      ),
                                      child: const Icon(
                                        Icons.chat_bubble_outline_rounded,
                                        color: Color(0xFF6C47FF),
                                        size: 32,
                                      ),
                                    ),
                                    const SizedBox(height: 16),
                                    Text(
                                      'MathCity Support xizmatiga xush kelibsiz!',
                                      textAlign: TextAlign.center,
                                      style: TextStyle(
                                        color: textPrimary,
                                        fontSize: 16,
                                        fontWeight: FontWeight.w800,
                                      ),
                                    ),
                                    const SizedBox(height: 8),
                                    Text(
                                      'Savollaringiz, takliflaringiz yoki to‘lovlar bo‘yicha yordam kerak bo‘lsa, xabar yozing yoki tezkor savollardan tanlang.',
                                      textAlign: TextAlign.center,
                                      style: TextStyle(
                                        color: textSecondary,
                                        fontSize: 12.5,
                                        height: 1.4,
                                      ),
                                    ),
                                    const SizedBox(height: 20),
                                    Wrap(
                                      spacing: 8,
                                      runSpacing: 8,
                                      alignment: WrapAlignment.center,
                                      crossAxisAlignment: WrapCrossAlignment.center,
                                      children: _quickPrompts.map((prompt) {
                                        return ActionChip(
                                          label: Text(
                                            prompt,
                                            style: TextStyle(
                                              fontSize: 12,
                                              fontWeight: FontWeight.w600,
                                              color: isDark
                                                  ? Colors.white
                                                  : const Color(0xFF6C47FF),
                                            ),
                                          ),
                                          backgroundColor: isDark
                                              ? const Color(0xFF2E2E3E)
                                              : const Color(0xFFEDE9FE),
                                          side: BorderSide.none,
                                          shape: RoundedRectangleBorder(
                                            borderRadius:
                                                BorderRadius.circular(20),
                                          ),
                                          onPressed: () => _sendMessage(quickText: prompt),
                                        );
                                      }).toList(),
                                    ),
                                  ],
                                ),
                              ),
                            )
                          : ListView.builder(
                              controller: _scrollController,
                              padding: const EdgeInsets.symmetric(
                                  horizontal: 16, vertical: 12),
                              itemCount: _messages.length,
                              itemBuilder: (context, index) {
                                final msg = _messages[index];
                                return _buildMessageBubble(
                                    msg, isDark, textPrimary);
                              },
                            ),
            ),

            // Attachment Preview Bar (if an image is selected)
            if (_selectedImageBytes != null)
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
                color: isDark ? const Color(0xFF222332) : const Color(0xFFF1F0F7),
                child: Row(
                  children: [
                    ClipRRect(
                      borderRadius: BorderRadius.circular(8),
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
                          const Text(
                            'Rasm biriktirildi',
                            style: TextStyle(
                              fontSize: 12,
                              fontWeight: FontWeight.w700,
                            ),
                          ),
                          Text(
                            _selectedImage?.name ?? 'image.jpg',
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: TextStyle(
                              fontSize: 11,
                              color: textSecondary,
                            ),
                          ),
                        ],
                      ),
                    ),
                    IconButton(
                      icon: const Icon(Icons.close_rounded, size: 20),
                      onPressed: _clearSelectedImage,
                      tooltip: 'Bekor qilish',
                    ),
                  ],
                ),
              ),

            // Input Bar
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
              decoration: BoxDecoration(
                color: cardBg,
                border: Border(
                  top: BorderSide(
                    color: isDark
                        ? Colors.white.withOpacity(0.08)
                        : Colors.black.withOpacity(0.06),
                  ),
                ),
              ),
              child: Row(
                children: [
                  // Attachment button
                  IconButton(
                    icon: const Icon(
                      Icons.add_photo_alternate_outlined,
                      color: Color(0xFF6C47FF),
                      size: 24,
                    ),
                    tooltip: 'Rasm biriktirish',
                    onPressed: _showImagePickerSheet,
                  ),
                  Expanded(
                    child: Container(
                      decoration: BoxDecoration(
                        color: isDark
                            ? const Color(0xFF2A2B3D)
                            : const Color(0xFFF1F0F7),
                        borderRadius: BorderRadius.circular(22),
                      ),
                      padding: const EdgeInsets.symmetric(horizontal: 16),
                      child: TextField(
                        controller: _textController,
                        style: TextStyle(color: textPrimary, fontSize: 13.5),
                        textInputAction: TextInputAction.send,
                        onSubmitted: (_) => _sendMessage(),
                        decoration: InputDecoration(
                          hintText: _selectedImage != null
                              ? 'Rasmga izoh yozing...'
                              : 'Xabaringizni yozing...',
                          hintStyle:
                              TextStyle(color: textSecondary, fontSize: 13),
                          border: InputBorder.none,
                          isDense: true,
                          contentPadding:
                              const EdgeInsets.symmetric(vertical: 11),
                        ),
                      ),
                    ),
                  ),
                  const SizedBox(width: 8),
                  GestureDetector(
                    onTap: _isSending ? null : () => _sendMessage(),
                    child: AnimatedContainer(
                      duration: const Duration(milliseconds: 180),
                      width: 42,
                      height: 42,
                      decoration: BoxDecoration(
                        gradient: const LinearGradient(
                          colors: [Color(0xFF6C47FF), Color(0xFF8B6BFF)],
                          begin: Alignment.topLeft,
                          end: Alignment.bottomRight,
                        ),
                        shape: BoxShape.circle,
                        boxShadow: [
                          BoxShadow(
                            color: const Color(0xFF6C47FF).withOpacity(0.35),
                            blurRadius: 8,
                            offset: const Offset(0, 3),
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
                                  strokeWidth: 2,
                                ),
                              )
                            : const Icon(
                                Icons.send_rounded,
                                color: Colors.white,
                                size: 19,
                              ),
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ],
        ),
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
          margin: const EdgeInsets.only(bottom: 10),
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
          constraints: BoxConstraints(
            maxWidth: MediaQuery.of(context).size.width * 0.85,
          ),
          decoration: BoxDecoration(
            color: isDark ? const Color(0xFF2B2416) : const Color(0xFFFFFBEB),
            borderRadius: BorderRadius.circular(14),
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
                style: TextStyle(
                  color: isDark ? const Color(0xFFFDE68A) : const Color(0xFF92400E),
                  fontSize: 12.5,
                  fontWeight: FontWeight.w700,
                  height: 1.35,
                ),
              ),
              const SizedBox(height: 2),
              Text(
                timeStr,
                style: TextStyle(
                  color: isDark ? Colors.white54 : const Color(0xFFB45309),
                  fontSize: 9.5,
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
        margin: const EdgeInsets.only(bottom: 10),
        constraints: BoxConstraints(
          maxWidth: MediaQuery.of(context).size.width * 0.78,
        ),
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
        decoration: BoxDecoration(
          color: isAdmin
              ? (isDark ? const Color(0xFF262738) : Colors.white)
              : const Color(0xFF6C47FF),
          borderRadius: BorderRadius.only(
            topLeft: const Radius.circular(16),
            topRight: const Radius.circular(16),
            bottomLeft: Radius.circular(isAdmin ? 2 : 16),
            bottomRight: Radius.circular(isAdmin ? 16 : 2),
          ),
          border: isAdmin
              ? Border.all(
                  color: isDark
                      ? Colors.white.withOpacity(0.08)
                      : Colors.black.withOpacity(0.06),
                )
              : null,
          boxShadow: [
            BoxShadow(
              color: Colors.black.withOpacity(0.04),
              blurRadius: 6,
              offset: const Offset(0, 2),
            ),
          ],
        ),
        child: Column(
          crossAxisAlignment:
              isAdmin ? CrossAxisAlignment.start : CrossAxisAlignment.end,
          children: [
            if (isAdmin)
              Padding(
                padding: const EdgeInsets.only(bottom: 4),
                child: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Container(
                      padding: const EdgeInsets.symmetric(
                          horizontal: 5, vertical: 1),
                      decoration: BoxDecoration(
                        color: const Color(0xFF6C47FF).withOpacity(0.12),
                        borderRadius: BorderRadius.circular(4),
                      ),
                      child: const Text(
                        'ADMIN',
                        style: TextStyle(
                          color: Color(0xFF6C47FF),
                          fontSize: 8.5,
                          fontWeight: FontWeight.w900,
                        ),
                      ),
                    ),
                    const SizedBox(width: 5),
                    Flexible(
                      child: Text(
                        msg.senderName,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(
                          color: textPrimary.withOpacity(0.7),
                          fontSize: 10,
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                    ),
                  ],
                ),
              ),

            // Image display
            if (hasImg)
              Padding(
                padding: const EdgeInsets.only(bottom: 6),
                child: GestureDetector(
                  onTap: () => _openImageFullScreen(context, msg.fullAttachmentUrl!),
                  child: ClipRRect(
                    borderRadius: BorderRadius.circular(10),
                    child: ConstrainedBox(
                      constraints: const BoxConstraints(
                        maxHeight: 220,
                        maxWidth: 260,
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
                                color: Color(0xFF6C47FF),
                              ),
                            ),
                          );
                        },
                        errorBuilder: (ctx, err, stack) {
                          return Container(
                            height: 100,
                            width: 180,
                            color: Colors.black12,
                            child: const Center(
                              child: Column(
                                mainAxisSize: MainAxisSize.min,
                                children: [
                                  Icon(Icons.broken_image_rounded,
                                      color: Colors.grey, size: 24),
                                  SizedBox(height: 4),
                                  Text(
                                    'Rasmni ochib bo‘lmadi',
                                    style: TextStyle(
                                        fontSize: 10, color: Colors.grey),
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

            // Text message (if any)
            if (msg.text.isNotEmpty)
              Text(
                msg.text,
                style: TextStyle(
                  color: isAdmin ? textPrimary : Colors.white,
                  fontSize: 13.5,
                  height: 1.35,
                ),
              ),

            const SizedBox(height: 3),
            Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Text(
                  timeStr,
                  style: TextStyle(
                    color: isAdmin
                        ? (isDark
                            ? const Color(0xFFA9A4CF)
                            : const Color(0xFF9E9AB4))
                        : Colors.white70,
                    fontSize: 9.5,
                  ),
                ),
                if (!isAdmin) ...[
                  const SizedBox(width: 4),
                  Icon(
                    msg.status == 'READ'
                        ? Icons.done_all_rounded
                        : Icons.done_rounded,
                    size: 13,
                    color: msg.status == 'READ'
                        ? const Color(0xFFFFD66B)
                        : Colors.white70,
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
