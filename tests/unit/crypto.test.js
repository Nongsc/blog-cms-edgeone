import test from 'node:test'
import assert from 'node:assert/strict'
import {
  decryptSecret,
  encryptSecret,
  hashPassword,
  validatePassword,
  verifyPassword,
} from '../../server/crypto.js'

process.env.MASTER_KEY ||= Buffer.alloc(32, 9).toString('base64')
process.env.JWT_SECRET ||= 'unit-test-jwt-secret-with-at-least-32-characters'
process.env.DEMO_MODE = 'true'

test('密码策略拒绝弱口令', () => {
  assert.ok(validatePassword('short').length > 0)
  assert.ok(validatePassword('onlylowercase12345').length > 0)
  assert.equal(validatePassword('StrongPassw0rd!').length, 0)
})

test('scrypt 哈希可校验且同一明文产生不同盐', async () => {
  const first = await hashPassword('StrongPassw0rd!')
  const second = await hashPassword('StrongPassw0rd!')
  assert.notEqual(first, second)
  assert.equal(await verifyPassword('StrongPassw0rd!', first), true)
  assert.equal(await verifyPassword('WrongPassword0', first), false)
})

test('AES-256-GCM 加密可往返，密文与 IV 每次不同', () => {
  const first = encryptSecret('github_pat_example_secret')
  const second = encryptSecret('github_pat_example_secret')
  assert.notDeepEqual(first, second)
  assert.equal(decryptSecret(first), 'github_pat_example_secret')
  assert.throws(() => decryptSecret({ ...first, tag: second.tag }))
})
