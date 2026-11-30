import 'dart:async';
import 'dart:convert';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:web_socket_channel/web_socket_channel.dart';
import '../../core/network/api_client.dart';
import '../../core/storage/storage_service.dart';
import '../../shared/providers/student_provider.dart';

class SupportMessageItem {
  final String id;
  final String senderType; // 'USER' or 'ADMIN'
  final String senderName;
  final String text;
  final DateTime createdAt;

  SupportMessageItem({
    required this.id,
    required this.senderType,
    required this.senderName,
    required this.text,
    required this.createdAt,
  });

  bool get isAdmin => senderType == 'ADMIN';

  factory SupportMessageItem.fromJson(Map<String, dynamic> json) {
    return SupportMessageItem(
      id: json['id']?.toString() ?? '',
      senderType: json['senderType']?.toString() ?? 'USER',
      senderName: json['senderName']?.toString() ?? json['senderRole']?.toString() ?? 'Foydalanuvchi',
      text: json['message']?.toString() ?? json['text']?.toString() ?? '',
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
  bool _isLoading = true;
  bool _isSending = false;
  bool _isConnected = false;
  String? _errorMessage;

  @override
  void initState() {
    super.initState();
    _loadMessages();
    _connectWebSocket();
  }

  @override
  void dispose() {
    _wsSubscription?.cancel();
    _wsChannel?.sink.close();
    _textController.dispose();
    _scrollController.dispose();
    super.dispose();
  }

  Future<void> _loadMessages() async {
    setState(() {
      _isLoading = true;
      _errorMessage = null;
    });

    try {
      final res = await ApiClient().dio.get('/support/messages');
      if (res.data != null && res.data['success'] == true) {
        final list = res.data['data'] as List<dynamic>? ?? [];
        final parsed = list
            .map((item) =>
                SupportMessageItem.fromJson(item as Map<String, dynamic>))
            .toList();

        if (mounted) {
          setState(() {
            _messages.clear();
            _messages.addAll(parsed);
            _isLoading = false;
          });
          _scrollToBottom();
        }
        return;
      }
    } catch (e) {
      if (mounted) {
        setState(() {
          _errorMessage =
              'Xabarlarni yuklab bo‘lmadi. Internet aloqasini tekshiring.';
          _isLoading = false;
        });
      }
    }
  }

  Future<void> _connectWebSocket() async {
    try {
      final token = await StorageService.getAuthToken();
      if (token == null || token.isEmpty) return;

      final baseUri = Uri.parse(ApiClient().dio.options.baseUrl);
      final wsScheme = baseUri.scheme == 'https' ? 'wss' : 'ws';
      final portStr = baseUri.hasPort ? ':${baseUri.port}' : '';
      final wsUrl =
          '$wsScheme://${baseUri.host}$portStr/ws?token=${Uri.encodeComponent(token)}';

      _wsChannel = WebSocketChannel.connect(Uri.parse(wsUrl));
      _wsSubscription = _wsChannel!.stream.listen(
        (data) {
          try {
            final json = jsonDecode(data.toString()) as Map<String, dynamic>;
            final type = json['type']?.toString();

            if (type == 'new_support_message' || type == 'support_reply') {
              final msgMap = json['message'] as Map<String, dynamic>?;
              if (msgMap != null && mounted) {
                final newMsg = SupportMessageItem.fromJson(msgMap);
                setState(() {
                  // Avoid duplicate if already added
                  if (!_messages.any((m) => m.id == newMsg.id)) {
                    _messages.add(newMsg);
                  }
                });
                _scrollToBottom();
              }
            } else if (type == 'auth_ok') {
              if (mounted) setState(() => _isConnected = true);
            } else if (type == 'user_updated') {
              // Real-time plan or coin grant pushed by Admin!
              ref.read(studentProvider.notifier).refreshProfile();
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
      );

      if (mounted) setState(() => _isConnected = true);
    } catch (_) {
      if (mounted) setState(() => _isConnected = false);
      _retryWebSocket();
    }
  }

  void _retryWebSocket() {
    Future.delayed(const Duration(seconds: 4), () {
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

  Future<void> _sendMessage() async {
    final text = _textController.text.trim();
    if (text.isEmpty || _isSending) return;

    HapticFeedback.lightImpact();
    setState(() => _isSending = true);
    _textController.clear();

    try {
      final res = await ApiClient().dio.post(
        '/support/messages',
        data: {'message': text}, // 'message' — backend Zod sxemasi talab qiladi
      );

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
      // 400/401/5xx xatolarini batafsil log qil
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
                      Text(
                        'Support Chat',
                        style: TextStyle(
                          color: textPrimary,
                          fontSize: 15,
                          fontWeight: FontWeight.w800,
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
                      Text(
                        _isConnected ? 'Admin onlayn' : 'Ulanmoqda...',
                        style: TextStyle(
                          color: textSecondary,
                          fontSize: 11,
                          fontWeight: FontWeight.w500,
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
                              child: Padding(
                                padding: const EdgeInsets.all(32),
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
                                      'Savollaringiz, takliflaringiz yoki to‘lovlar bo‘yicha yordam kerak bo‘lsa, xabar yozing.',
                                      textAlign: TextAlign.center,
                                      style: TextStyle(
                                        color: textSecondary,
                                        fontSize: 12.5,
                                        height: 1.4,
                                      ),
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

            // Input Bar
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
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
                          hintText: 'Xabaringizni yozing...',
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
                    onTap: _isSending ? null : _sendMessage,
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
    final timeStr =
        '${msg.createdAt.hour.toString().padLeft(2, '0')}:${msg.createdAt.minute.toString().padLeft(2, '0')}';

    return Align(
      alignment: isAdmin ? Alignment.centerLeft : Alignment.centerRight,
      child: Container(
        margin: const EdgeInsets.only(bottom: 10),
        constraints: BoxConstraints(
          maxWidth: MediaQuery.of(context).size.width * 0.78,
        ),
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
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
                padding: const EdgeInsets.only(bottom: 3),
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
                    Text(
                      msg.senderName,
                      style: TextStyle(
                        color: textPrimary.withOpacity(0.7),
                        fontSize: 10,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                  ],
                ),
              ),
            Text(
              msg.text,
              style: TextStyle(
                color: isAdmin
                    ? textPrimary
                    : Colors.white,
                fontSize: 13.5,
                height: 1.35,
              ),
            ),
            const SizedBox(height: 3),
            Text(
              timeStr,
              style: TextStyle(
                color: isAdmin
                    ? (isDark ? const Color(0xFFA9A4CF) : const Color(0xFF9E9AB4))
                    : Colors.white70,
                fontSize: 9.5,
              ),
            ),
          ],
        ),
      ),
    );
  }
}
