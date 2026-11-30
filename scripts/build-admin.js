#!/usr/bin/env node

/**
 * MathCity AI — Netlify Admin Panel Build Script
 * Prepares backend/public/admin for production deployment on Netlify.
 */

const fs = require('fs');
const path = require('path');

const rootDir = path.resolve(__dirname, '..');
const adminDir = path.resolve(rootDir, 'backend/public/admin');

console.log('🚀 [Netlify Admin Build] Starting preparation for MathCity Admin Portal...');

// 1. Ensure target directory exists
if (!fs.existsSync(adminDir)) {
  console.error(`❌ Admin directory not found: ${adminDir}`);
  process.exit(1);
}

// 2. Ensure assets/logos/mathcity_logo.png exists
const logoDest = path.join(adminDir, 'assets/logos/mathcity_logo.png');
if (!fs.existsSync(logoDest)) {
  const logoSrc = path.join(rootDir, 'frontend/assets/logos/mathcity_logo.png');
  if (fs.existsSync(logoSrc)) {
    fs.mkdirSync(path.dirname(logoDest), { recursive: true });
    fs.copyFileSync(logoSrc, logoDest);
    console.log('✅ Favicon copied to admin assets.');
  }
}

// 3. Ensure _redirects file exists
const redirectsPath = path.join(adminDir, '_redirects');
if (!fs.existsSync(redirectsPath)) {
  fs.writeFileSync(redirectsPath, '/*    /index.html   200\n', 'utf8');
  console.log('✅ Netlify _redirects created.');
}

// 4. Inject runtime API_URL into index.html if specified in environment
const apiUrl = process.env.API_URL 
  || process.env.VITE_API_URL 
  || process.env.NEXT_PUBLIC_API_URL 
  || process.env.MATHCITY_API_URL
  || process.env.mathcityaiapi
  || process.env.MATHCITYAIAPI
  || 'https://mathcity-ai-api.onrender.com';
const indexPath = path.join(adminDir, 'index.html');

if (fs.existsSync(indexPath)) {
  let html = fs.readFileSync(indexPath, 'utf8');

  if (apiUrl) {
    const cleanUrl = apiUrl.replace(/\/+$/, '');
    console.log(`🌐 Injecting custom API URL into index.html: ${cleanUrl}`);
    
    // Check if meta tag already exists
    if (html.includes('meta name="api-base-url"')) {
      html = html.replace(/<meta name="api-base-url"[^>]*>/, `<meta name="api-base-url" content="${cleanUrl}">`);
    } else {
      html = html.replace('<head>', `<head>\n  <meta name="api-base-url" content="${cleanUrl}">`);
    }
    fs.writeFileSync(indexPath, html, 'utf8');
  }

  // 5. Security audit of the HTML: check for any leaked database passwords or private keys
  const forbiddenPatterns = [
    /postgresql:\/\/[^:]+:[^@]+@/i,
    /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
    /sk_live_[0-9a-zA-Z]+/,
  ];

  for (const pattern of forbiddenPatterns) {
    if (pattern.test(html)) {
      console.error('🚨 [SECURITY ALERT] Sensitive credential pattern detected in index.html!');
      process.exit(1);
    }
  }
}

console.log('✅ [Netlify Admin Build] Admin panel is ready for Netlify deployment!');
