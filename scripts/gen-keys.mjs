import crypto from 'crypto';
const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
console.log('CONFIG_SIGN_PRIVATE=' + privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64'));
console.log('PINNED_PUBKEY=' + publicKey.export({ type: 'spki', format: 'der' }).toString('base64'));
