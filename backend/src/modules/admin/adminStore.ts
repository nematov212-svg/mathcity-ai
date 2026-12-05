import bcrypt from 'bcryptjs';
import { config } from '../../config/env.js';

export interface AdminAccount {
  id: string;
  username: string;
  email: string;
  passwordHash: string;
  role: 'SUPER_ADMIN' | 'ADMIN';
  name: string;
  mustChangePassword: boolean;
  createdAt: string;
  updatedAt: string;
  lastLoginAt?: string;
}

export interface AdminAuditLogEntry {
  id: string;
  adminId: string;
  adminUsername: string;
  action: string;
  targetType: string;
  targetId?: string;
  details?: Record<string, any>;
  ipAddress?: string;
  createdAt: string;
}

type AdminPublicAccount = Omit<AdminAccount, 'passwordHash'>;

class AdminStore {
  private admin: AdminAccount;
  private auditLogs: AdminAuditLogEntry[] = [];

  constructor() {
    const configuredLogin = config.adminLogin.trim();
    const configuredEmail = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();

    this.admin = {
      id: 'admin-01',
      username: configuredLogin,
      email: configuredLogin.includes('@') ? configuredLogin.toLowerCase() : configuredEmail,
      passwordHash: config.adminPasswordHash,
      role: 'SUPER_ADMIN',
      name: process.env.ADMIN_NAME || 'MathCity Bosh Administrator',
      mustChangePassword: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    this.logAction({
      adminId: 'system',
      adminUsername: 'system',
      action: 'SYSTEM_INIT',
      targetType: 'ADMIN_STORE',
      details: {
        message: 'Administrator xotirasi xavfsiz ishga tushirildi',
        username: this.admin.username,
        role: this.admin.role,
      },
    });
  }

  getAdmin(): AdminPublicAccount {
    const { passwordHash, ...admin } = this.admin;
    return admin;
  }

  verifyCredentials(
    identifier: string,
    password: string
  ): { success: boolean; admin?: AdminPublicAccount; error?: string; notConfigured?: boolean } {
    if (!config.isAdminConfigured || !this.admin.username || !this.admin.passwordHash) {
      return {
        success: false,
        notConfigured: true,
        error: 'Administrator hisobi server muhitida (ADMIN_LOGIN va ADMIN_PASSWORD_HASH yoki ADMIN_PASSWORD) sozlanmagan.',
      };
    }

    const cleanId = (identifier || '').trim().toLowerCase();
    const loginMatches =
      cleanId === this.admin.username.toLowerCase() ||
      (this.admin.email ? cleanId === this.admin.email.toLowerCase() : false);
    const passwordMatches = bcrypt.compareSync(password, this.admin.passwordHash);

    if (!loginMatches || !passwordMatches) {
      this.logAction({
        adminId: 'unknown',
        adminUsername: 'unknown',
        action: 'FAILED_LOGIN_ATTEMPT',
        targetType: 'AUTH',
        details: { reason: 'Noto‘g‘ri login yoki parol kiritildi' },
      });
      return { success: false, error: 'Login yoki parol noto‘g‘ri.' };
    }

    this.admin.lastLoginAt = new Date().toISOString();
    this.logAction({
      adminId: this.admin.id,
      adminUsername: this.admin.username,
      action: 'ADMIN_LOGIN_SUCCESS',
      targetType: 'AUTH',
      details: { timestamp: this.admin.lastLoginAt },
    });

    return { success: true, admin: this.getAdmin() };
  }

  logAction(entry: Omit<AdminAuditLogEntry, 'id' | 'createdAt'>): void {
    const log: AdminAuditLogEntry = {
      id: `audit-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
      ...entry,
      createdAt: new Date().toISOString(),
    };
    this.auditLogs.unshift(log);
    // Keep last 500 audit entries
    if (this.auditLogs.length > 500) {
      this.auditLogs.pop();
    }
  }

  getAuditLogs(): AdminAuditLogEntry[] {
    return this.auditLogs;
  }
}

export const adminStore = new AdminStore();
