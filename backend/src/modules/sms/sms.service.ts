import { repository } from '../../utils/repository.js';

interface EskizAuthResponse {
  message?: string;
  data?: {
    token: string;
  };
  token?: string;
}

export class SmsService {
  private static instance: SmsService;
  private eskizToken: string | null = process.env.ESKIZ_TOKEN || null;
  private tokenExpiresAt: number = 0;

  private constructor() {}

  public static getInstance(): SmsService {
    if (!SmsService.instance) {
      SmsService.instance = new SmsService();
    }
    return SmsService.instance;
  }

  /**
   * Normalize Uzbekistan phone number to international 998XXXXXXXXX format
   */
  public normalizePhone(phone: string): string {
    const digits = phone.replace(/\D/g, '');
    if (digits.startsWith('998') && digits.length === 12) {
      return digits;
    }
    if (digits.length === 9) {
      return `998${digits}`;
    }
    return digits;
  }

  /**
   * Authenticate with Eskiz.uz API to obtain JWT token
   */
  private async getAuthToken(): Promise<string | null> {
    const email = process.env.ESKIZ_EMAIL;
    const password = process.env.ESKIZ_PASSWORD;

    if (!email || !password) {
      return null;
    }

    if (this.eskizToken && Date.now() < this.tokenExpiresAt) {
      return this.eskizToken;
    }

    try {
      const response = await fetch('https://notify.eskiz.uz/api/auth/login', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ email, password }),
      });

      if (!response.ok) {
        console.warn(`[SMS Service] Eskiz auth failed with status ${response.status}`);
        return null;
      }

      const json = (await response.json()) as EskizAuthResponse;
      const token = json.data?.token || json.token;
      if (token) {
        this.eskizToken = token;
        // Valid for 25 days
        this.tokenExpiresAt = Date.now() + 25 * 24 * 60 * 60 * 1000;
        return token;
      }
    } catch (err: any) {
      console.warn(`[SMS Service] Eskiz auth exception: ${err.message}`);
    }

    return null;
  }

  /**
   * Sends SMS with retry and automatic fallback logging
   */
  public async sendSms(
    userId: string,
    rawPhone: string,
    message: string
  ): Promise<{ success: boolean; status: 'SENT' | 'FAILED'; providerResponse?: string; error?: string }> {
    const phone = this.normalizePhone(rawPhone);
    if (!phone || phone.length < 9) {
      await repository.createSmsLog(userId, rawPhone, message, 'FAILED', 'Telefon raqami noto‘g‘ri');
      return { success: false, status: 'FAILED', error: 'Telefon raqami noto‘g‘ri' };
    }

    const isMock = process.env.ESKIZ_MOCK === 'true' || !process.env.ESKIZ_EMAIL;

    if (isMock) {
      console.log(`📱 [Eskiz SMS Mock] Yuborildi: +${phone} -> "${message}"`);
      await repository.createSmsLog(userId, phone, message, 'SENT', 'Mock SMS muvaffaqiyatli yetkazildi');
      return { success: true, status: 'SENT', providerResponse: 'Mock SMS muvaffaqiyatli yetkazildi' };
    }

    // Real sending via Eskiz.uz API with 1 retry
    let lastError: string | undefined;
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const token = await this.getAuthToken();
        if (!token) {
          throw new Error('Eskiz.uz token olinmadi');
        }

        const formData = new URLSearchParams();
        formData.append('mobile_phone', phone);
        formData.append('message', message);
        formData.append('from', process.env.ESKIZ_FROM || '4546');

        const response = await fetch('https://notify.eskiz.uz/api/message/sms/send', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: formData.toString(),
        });

        const respText = await response.text();

        if (response.ok) {
          await repository.createSmsLog(userId, phone, message, 'SENT', respText);
          return { success: true, status: 'SENT', providerResponse: respText };
        } else {
          lastError = `HTTP ${response.status}: ${respText}`;
        }
      } catch (err: any) {
        lastError = err.message;
      }

      if (attempt < 2) {
        await new Promise((resolve) => setTimeout(resolve, 2000));
      }
    }

    await repository.createSmsLog(userId, phone, message, 'FAILED', lastError);
    return { success: false, status: 'FAILED', error: lastError };
  }
}

export const smsService = SmsService.getInstance();
