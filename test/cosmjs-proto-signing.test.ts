/**
 * Like-for-like cross-check against @cosmjs/proto-signing (dev dependency
 * only): the same bank send, built once with cosmjs' Registry /
 * makeAuthInfoBytes / makeSignBytes and once with this package, must give
 * byte-identical TxBody, AuthInfo, SignDoc and TxRaw. cosmjs has no
 * THORChain message types, so those are covered by the reference encoder in
 * cosmos-proto.test.ts instead.
 */
import { describe, expect, it } from 'vitest'
import { Registry, encodePubkey, makeAuthInfoBytes, makeSignBytes, makeSignDoc } from '@cosmjs/proto-signing'
import { TxRaw } from 'cosmjs-types/cosmos/tx/v1beta1/tx'

import {
  BANK_MSG_SEND_TYPE_URL,
  bytesToHex,
  encodeAuthInfo,
  encodeBankMsgSend,
  encodeSignDoc,
  encodeTxBody,
  encodeTxRaw,
} from '../src/cosmos-proto.js'

const PUB = Uint8Array.from({ length: 33 }, (_, i) => (i === 0 ? 0x02 : i))
const FROM = 'cosmos1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq'
const TO = 'cosmos1pppppppppppppppppppppppppppppppppppppp'

describe('a MsgSend transaction vs @cosmjs/proto-signing', () => {
  const amount = [{ denom: 'uatom', amount: '1500000' }]
  const fee = [{ denom: 'uatom', amount: '2500' }]
  const registry = new Registry()

  for (const memo of ['', 'invoice 42']) {
    it(`gives identical body, auth info, sign doc and TxRaw bytes (memo ${JSON.stringify(memo)})`, () => {
      const msgValue = { fromAddress: FROM, toAddress: TO, amount }

      // cosmjs
      const refBody = registry.encodeTxBody({ messages: [{ typeUrl: BANK_MSG_SEND_TYPE_URL, value: msgValue }], memo })
      const refPubkey = encodePubkey({ type: 'tendermint/PubKeySecp256k1', value: Buffer.from(PUB).toString('base64') })
      const refAuthInfo = makeAuthInfoBytes([{ pubkey: refPubkey, sequence: 9 }], fee, 200_000, undefined, undefined)
      const refSignDoc = makeSignDoc(refBody, refAuthInfo, 'cosmoshub-4', 4242)

      // this package
      const body = encodeTxBody({ messages: [{ typeUrl: BANK_MSG_SEND_TYPE_URL, value: encodeBankMsgSend(msgValue) }], memo })
      const authInfo = encodeAuthInfo({ publicKey: PUB, sequence: 9, fee: { amount: fee, gasLimit: 200_000 } })
      const signDoc = encodeSignDoc({ bodyBytes: body, authInfoBytes: authInfo, chainId: 'cosmoshub-4', accountNumber: 4242 })

      expect(bytesToHex(body)).toBe(bytesToHex(refBody))
      expect(bytesToHex(authInfo)).toBe(bytesToHex(refAuthInfo))
      expect(bytesToHex(signDoc)).toBe(bytesToHex(makeSignBytes(refSignDoc)))

      const signature = Uint8Array.from({ length: 64 }, (_, i) => 255 - i)
      const raw = encodeTxRaw({ bodyBytes: body, authInfoBytes: authInfo, signatures: [signature] })
      const refRaw = TxRaw.encode(TxRaw.fromPartial({ bodyBytes: refBody, authInfoBytes: refAuthInfo, signatures: [signature] })).finish()
      expect(bytesToHex(raw)).toBe(bytesToHex(refRaw))
    })
  }
})
