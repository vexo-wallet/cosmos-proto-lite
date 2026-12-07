/**
 * Cross-checks the hand-written protobuf encoder against cosmjs-types (the
 * ts-proto codecs for the Cosmos SDK envelope, and its BinaryWriter/Reader
 * for a field-by-field reference of the THORChain messages). cosmjs-types is
 * dev-time only — the package itself ships without it.
 */
import { describe, it, expect } from 'vitest'
import { TxBody, AuthInfo, SignDoc, TxRaw } from 'cosmjs-types/cosmos/tx/v1beta1/tx'
import { PubKey } from 'cosmjs-types/cosmos/crypto/secp256k1/keys'
import { Any } from 'cosmjs-types/google/protobuf/any'
import { SignMode } from 'cosmjs-types/cosmos/tx/signing/v1beta1/signing'
import { BinaryReader, BinaryWriter } from 'cosmjs-types/binary'

import {
  SIGN_MODE_DIRECT,
  encodeAny,
  encodeAuthInfo,
  encodeCosmosCoin,
  encodeSecp256k1PubKey,
  encodeSignDoc,
  encodeThorMsgDeposit,
  encodeThorMsgSend,
  encodeTxBody,
  encodeTxRaw,
  encodeVarint,
  bytesToHex,
} from '../src/cosmos-proto.js'

const PUB = Uint8Array.from({ length: 33 }, (_, i) => (i === 0 ? 0x02 : i))
const ADDR_A = Uint8Array.from({ length: 20 }, (_, i) => 0xa0 + i)
const ADDR_B = Uint8Array.from({ length: 20 }, (_, i) => 0xb0 + i)

// Reference encoder for the THORChain messages, written field-by-field with
// cosmjs-types' BinaryWriter (the ts-proto runtime), from the definitions in
// thornode `proto/thorchain/v1/types/msg_send.proto`, `msg_deposit.proto`
// and `proto/thorchain/v1/common/common.proto`.
type RefAsset = { chain: string; symbol: string; ticker: string; synth?: boolean; trade?: boolean; secured?: boolean }
type RefCoin = { asset: RefAsset; amount: string; decimals?: number }

function refAsset(a: RefAsset): Uint8Array {
  const w = new BinaryWriter()
  if (a.chain) w.uint32(10).string(a.chain)
  if (a.symbol) w.uint32(18).string(a.symbol)
  if (a.ticker) w.uint32(26).string(a.ticker)
  if (a.synth) w.uint32(32).bool(true)
  if (a.trade) w.uint32(40).bool(true)
  if (a.secured) w.uint32(48).bool(true)
  return w.finish()
}
function refThorCoin(c: RefCoin): Uint8Array {
  const w = new BinaryWriter()
  w.uint32(10).bytes(refAsset(c.asset))
  if (c.amount) w.uint32(18).string(c.amount)
  if (c.decimals) w.uint32(24).int64(c.decimals)
  return w.finish()
}
function refCosmosCoin(c: { denom: string; amount: string }): Uint8Array {
  const w = new BinaryWriter()
  if (c.denom) w.uint32(10).string(c.denom)
  if (c.amount) w.uint32(18).string(c.amount)
  return w.finish()
}
function refMsgSend(m: { from: Uint8Array; to: Uint8Array; amount: { denom: string; amount: string }[] }): Uint8Array {
  const w = new BinaryWriter()
  if (m.from.length) w.uint32(10).bytes(m.from)
  if (m.to.length) w.uint32(18).bytes(m.to)
  for (const c of m.amount) w.uint32(26).bytes(refCosmosCoin(c))
  return w.finish()
}
function refMsgDeposit(m: { coins: RefCoin[]; memo: string; signer: Uint8Array }): Uint8Array {
  const w = new BinaryWriter()
  for (const c of m.coins) w.uint32(10).bytes(refThorCoin(c))
  if (m.memo) w.uint32(18).string(m.memo)
  if (m.signer.length) w.uint32(26).bytes(m.signer)
  return w.finish()
}
/** Decode a MsgDeposit with BinaryReader, checking tags and wire types. */
function readMsgDeposit(bytes: Uint8Array): { coins: { asset: RefAsset; amount: string; decimals: number }[]; memo: string; signer: Uint8Array } {
  const r = new BinaryReader(bytes)
  const out: { coins: { asset: RefAsset; amount: string; decimals: number }[]; memo: string; signer: Uint8Array } = { coins: [], memo: '', signer: new Uint8Array(0) }
  while (r.pos < r.len) {
    const tag = r.uint32()
    switch (tag) {
      case 10: {
        const cr = new BinaryReader(r.bytes())
        const coin = { asset: { chain: '', symbol: '', ticker: '' } as RefAsset, amount: '', decimals: 0 }
        while (cr.pos < cr.len) {
          const t = cr.uint32()
          if (t === 10) {
            const ar = new BinaryReader(cr.bytes())
            while (ar.pos < ar.len) {
              const at = ar.uint32()
              if (at === 10) coin.asset.chain = ar.string()
              else if (at === 18) coin.asset.symbol = ar.string()
              else if (at === 26) coin.asset.ticker = ar.string()
              else if (at === 32) coin.asset.synth = ar.bool()
              else if (at === 40) coin.asset.trade = ar.bool()
              else if (at === 48) coin.asset.secured = ar.bool()
              else throw new Error(`unexpected asset tag ${at}`)
            }
          } else if (t === 18) coin.amount = cr.string()
          else if (t === 24) coin.decimals = Number(cr.int64())
          else throw new Error(`unexpected coin tag ${t}`)
        }
        out.coins.push(coin)
        break
      }
      case 18: out.memo = r.string(); break
      case 26: out.signer = r.bytes(); break
      default: throw new Error(`unexpected MsgDeposit tag ${tag}`)
    }
  }
  return out
}

describe('encodeVarint', () => {
  it('matches the protobuf spec vectors', () => {
    expect(bytesToHex(encodeVarint(0))).toBe('00')
    expect(bytesToHex(encodeVarint(1))).toBe('01')
    expect(bytesToHex(encodeVarint(127))).toBe('7f')
    expect(bytesToHex(encodeVarint(128))).toBe('8001')
    expect(bytesToHex(encodeVarint(300))).toBe('ac02')
    // 600_000_000 = 0x23C34600 → 7-bit groups 0x00,0x0c,0x0d,0x1e,0x02
    expect(bytesToHex(encodeVarint(600_000_000))).toBe('808c8d9e02')
    expect(bytesToHex(encodeVarint(600_000_000))).toBe(bytesToHex(new BinaryWriter().uint64(600_000_000).finish()))
    expect(bytesToHex(encodeVarint(2n ** 63n))).toBe('80808080808080808001')
  })

  it('rejects negatives', () => {
    expect(() => encodeVarint(-1)).toThrow()
  })
})

describe('Cosmos envelope vs cosmjs-types', () => {
  const msgAny = { typeUrl: '/types.MsgDeposit', value: Uint8Array.from([1, 2, 3]) }

  it('encodes Any identically', () => {
    expect(bytesToHex(encodeAny(msgAny))).toBe(bytesToHex(Any.encode(Any.fromPartial(msgAny)).finish()))
  })

  it('encodes a Coin identically', () => {
    const ours = encodeCosmosCoin({ denom: 'rune', amount: '1000000000' })
    expect(ours).toEqual(Uint8Array.from(Buffer.from('0a0472756e65120a31303030303030303030', 'hex')))
  })

  it('encodes TxBody identically (with and without memo)', () => {
    for (const memo of ['', 'hello']) {
      const ours = encodeTxBody({ messages: [msgAny], memo })
      const ref = TxBody.encode(TxBody.fromPartial({ messages: [msgAny], memo })).finish()
      expect(bytesToHex(ours)).toBe(bytesToHex(ref))
    }
  })

  it('encodes the secp256k1 PubKey identically', () => {
    expect(bytesToHex(encodeSecp256k1PubKey(PUB))).toBe(bytesToHex(PubKey.encode(PubKey.fromPartial({ key: PUB })).finish()))
    expect(() => encodeSecp256k1PubKey(PUB.slice(0, 32))).toThrow()
  })

  it('encodes AuthInfo identically (DIRECT mode, empty fee amount)', () => {
    const ours = encodeAuthInfo({ publicKey: PUB, sequence: 7, fee: { amount: [], gasLimit: 600_000_000 } })
    const ref = AuthInfo.encode(
      AuthInfo.fromPartial({
        signerInfos: [
          {
            publicKey: { typeUrl: '/cosmos.crypto.secp256k1.PubKey', value: PubKey.encode(PubKey.fromPartial({ key: PUB })).finish() },
            modeInfo: { single: { mode: SignMode.SIGN_MODE_DIRECT } },
            sequence: BigInt(7),
          },
        ],
        fee: { amount: [], gasLimit: BigInt(600_000_000), payer: '', granter: '' },
      }),
    ).finish()
    expect(SIGN_MODE_DIRECT).toBe(SignMode.SIGN_MODE_DIRECT)
    expect(bytesToHex(ours)).toBe(bytesToHex(ref))
  })

  it('encodes AuthInfo identically with a fee amount and sequence 0', () => {
    const ours = encodeAuthInfo({ publicKey: PUB, sequence: 0, fee: { amount: [{ denom: 'rune', amount: '2000000' }], gasLimit: 6_000_000 } })
    const ref = AuthInfo.encode(
      AuthInfo.fromPartial({
        signerInfos: [
          {
            publicKey: { typeUrl: '/cosmos.crypto.secp256k1.PubKey', value: PubKey.encode(PubKey.fromPartial({ key: PUB })).finish() },
            modeInfo: { single: { mode: SignMode.SIGN_MODE_DIRECT } },
            sequence: BigInt(0),
          },
        ],
        fee: { amount: [{ denom: 'rune', amount: '2000000' }], gasLimit: BigInt(6_000_000), payer: '', granter: '' },
      }),
    ).finish()
    expect(bytesToHex(ours)).toBe(bytesToHex(ref))
  })

  it('encodes SignDoc and TxRaw identically', () => {
    const bodyBytes = encodeTxBody({ messages: [msgAny], memo: '' })
    const authInfoBytes = encodeAuthInfo({ publicKey: PUB, sequence: 3, fee: { amount: [], gasLimit: 6_000_000 } })
    const ours = encodeSignDoc({ bodyBytes, authInfoBytes, chainId: 'thorchain-1', accountNumber: 123456 })
    const ref = SignDoc.encode(SignDoc.fromPartial({ bodyBytes, authInfoBytes, chainId: 'thorchain-1', accountNumber: BigInt(123456) })).finish()
    expect(bytesToHex(ours)).toBe(bytesToHex(ref))

    const sig = Uint8Array.from({ length: 64 }, (_, i) => i)
    const rawOurs = encodeTxRaw({ bodyBytes, authInfoBytes, signatures: [sig] })
    const rawRef = TxRaw.encode(TxRaw.fromPartial({ bodyBytes, authInfoBytes, signatures: [sig] })).finish()
    expect(bytesToHex(rawOurs)).toBe(bytesToHex(rawRef))

    // And it round-trips through the reference decoder.
    const decoded = TxRaw.decode(rawOurs)
    expect(bytesToHex(decoded.bodyBytes)).toBe(bytesToHex(bodyBytes))
    expect(TxBody.decode(decoded.bodyBytes).messages[0]?.typeUrl).toBe('/types.MsgDeposit')
  })
})

describe('THORChain messages vs a BinaryWriter reference', () => {
  it('encodes types.MsgSend identically', () => {
    const amount = [{ denom: 'rune', amount: '150000000' }]
    const ours = encodeThorMsgSend({ fromAddress: ADDR_A, toAddress: ADDR_B, amount })
    expect(bytesToHex(ours)).toBe(bytesToHex(refMsgSend({ from: ADDR_A, to: ADDR_B, amount })))
  })

  it('encodes types.MsgDeposit identically, omitting defaults', () => {
    const memo = '~:alice:THOR:thor1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq'
    const coins = [{ asset: { chain: 'THOR', symbol: 'RUNE', ticker: 'RUNE' }, amount: '1105120000' }]
    const ours = encodeThorMsgDeposit({ coins, memo, signer: ADDR_A })
    expect(bytesToHex(ours)).toBe(bytesToHex(refMsgDeposit({ coins, memo, signer: ADDR_A })))

    const decoded = readMsgDeposit(ours)
    expect(decoded.memo).toBe(memo)
    expect(decoded.coins).toEqual([{ asset: { chain: 'THOR', symbol: 'RUNE', ticker: 'RUNE' }, amount: '1105120000', decimals: 0 }])
    expect(bytesToHex(decoded.signer)).toBe(bytesToHex(ADDR_A))
  })

  it('encodes asset flags and decimals when set', () => {
    const coins = [{ asset: { chain: 'ETH', symbol: 'USDC-0XA0B8', ticker: 'USDC', secured: true }, amount: '5', decimals: 6 }]
    const ours = encodeThorMsgDeposit({ coins, memo: 'x', signer: ADDR_B })
    expect(bytesToHex(ours)).toBe(bytesToHex(refMsgDeposit({ coins, memo: 'x', signer: ADDR_B })))
    const decoded = readMsgDeposit(ours)
    expect(decoded.coins[0]).toEqual({ asset: { chain: 'ETH', symbol: 'USDC-0XA0B8', ticker: 'USDC', secured: true }, amount: '5', decimals: 6 })
  })

  it('has the hand-derived byte layout for a THOR.RUNE coin', () => {
    // Asset: 0a04 THOR | 1204 RUNE | 1a04 RUNE ; Coin: 0a12 <asset> | 120a "1000000000"
    const ours = encodeThorMsgDeposit({ coins: [{ asset: { chain: 'THOR', symbol: 'RUNE', ticker: 'RUNE' }, amount: '1000000000' }], memo: '', signer: new Uint8Array(0) })
    const asset = '0a0454484f52' + '120452554e45' + '1a0452554e45'
    const coin = '0a12' + asset + '120a' + Buffer.from('1000000000').toString('hex')
    expect(bytesToHex(ours)).toBe('0a20' + coin)
  })
})
