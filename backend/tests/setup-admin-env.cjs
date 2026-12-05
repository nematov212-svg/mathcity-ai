const { randomBytes } = require('node:crypto');
const bcrypt = require('bcryptjs');

const randomSecret = () => randomBytes(32).toString('base64url');
const testPassword = randomSecret();

process.env.ADMIN_LOGIN = `test-admin-${randomBytes(8).toString('hex')}`;
process.env.TEST_ADMIN_PASSWORD = testPassword;
process.env.ADMIN_PASSWORD_HASH = bcrypt.hashSync(testPassword, 10);
process.env.JWT_SECRET = randomSecret();
process.env.CLICK_SECRET_KEY = randomSecret();
