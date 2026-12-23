// Display language selection: Chinese for zh / zh-CN / zh-TW, English otherwise.
import { assert, test } from 'orca/testing'
import { langOf, pickLocale, resolveLang } from './locale'

test('zh, zh-CN and zh-TW are Chinese; en and en-US are English', () => {
  assert.equal(langOf('zh'), 'zh')
  assert.equal(langOf('zh-CN'), 'zh')
  assert.equal(langOf('zh-TW'), 'zh')
  assert.equal(langOf('zh-Hans'), 'zh')
  assert.equal(langOf('ZH-cn'), 'zh')
  assert.equal(langOf('en'), 'en')
  assert.equal(langOf('en-US'), 'en')
  assert.equal(langOf('fr-FR'), 'en')
})

test('a missing or empty locale falls back to English', () => {
  assert.equal(langOf(undefined), 'en')
  assert.equal(langOf(null), 'en')
  assert.equal(langOf(''), 'en')
  assert.equal(langOf('   '), 'en')
  assert.equal(langOf(42), 'en')
})

test('picks Orca locale first, then navigator.language, then English', () => {
  assert.equal(pickLocale('zh-CN', 'en-US'), 'zh-CN')
  assert.equal(pickLocale('', 'zh-TW'), 'zh-TW')
  assert.equal(pickLocale(undefined, 'zh'), 'zh')
  assert.equal(pickLocale('', undefined), 'en')
  assert.equal(pickLocale('  ', null, 'en-GB'), 'en-GB')
  assert.equal(resolveLang(undefined, 'zh-TW'), 'zh')
  assert.equal(resolveLang('en-US', 'zh-CN'), 'en')
  assert.equal(resolveLang(undefined, undefined), 'en')
})
