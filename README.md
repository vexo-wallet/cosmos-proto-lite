# @vexowallet/cosmos-proto-lite

Minimal, dependency-free protobuf encoding for Cosmos SDK transactions
(`TxRaw`, `SIGN_MODE_DIRECT`) and THORChain `MsgSend` / `MsgDeposit`, without cosmjs.

## The problem

Cosmos SDK >= 0.47 only accepts protobuf `TxRaw` bytes on
`POST /cosmos/tx/v1beta1/txs`; the legacy Amino-JSON body is gone. The usual way
to build those bytes is `@cosmjs/proto-signing` + `@cosmjs/stargate` +
protobuf runtime + generated code, which is heavy for a React Native bundle or a
small signer. THORChain adds a second problem: its messages are not in cosmjs at
all, and the node refuses the generic bank send.

This package hand-encodes only what a simple signer needs, in about 250 lines of
plain TypeScript with zero runtime dependencies. proto3 defaults are omitted
exactly as protobufjs does, and the output is checked byte-for-byte against
`cosmjs-types` and `@cosmjs/proto-signing` in the test suite.

## Install

```sh
npm install @vexowallet/cosmos-proto-lite
```

Node >= 18 (or any runtime with `Uint8Array` and `TextEncoder`), ESM only.

## Quickstart

Build the bytes to sign for a THORChain `MsgDeposit` (a RUNE deposit carrying a
memo), then assemble the final `TxRaw` once you have a signature:

```js
import {
  THOR_MSG_DEPOSIT_TYPE_URL,
  encodeThorMsgDeposit,
  encodeTxBody,
  encodeAuthInfo,
  encodeSignDoc,
  encodeTxRaw,
  bytesToHex,
} from '@vexowallet/cosmos-proto-lite';

const signer = new Uint8Array(20).fill(0xa0);                 // raw 20-byte account id
const publicKey = Uint8Array.from({ length: 33 }, (_, i) => (i === 0 ? 0x02 : i)); // compressed secp256k1

const msg = encodeThorMsgDeposit({
  coins: [{ asset: { chain: 'THOR', symbol: 'RUNE', ticker: 'RUNE' }, amount: '1000000000' }],
  memo: '=:ETH.ETH:0x0000000000000000000000000000000000000001',
  signer,
});

const bodyBytes = encodeTxBody({ messages: [{ typeUrl: THOR_MSG_DEPOSIT_TYPE_URL, value: msg }], memo: '' });
const authInfoBytes = encodeAuthInfo({ publicKey, sequence: 3, fee: { amount: [], gasLimit: 6_000_000 } });

// SIGN_MODE_DIRECT: sign sha256(signDoc) with secp256k1 (not provided here).
const signDoc = encodeSignDoc({ bodyBytes, authInfoBytes, chainId: 'thorchain-1', accountNumber: 123456 });
const signature = new Uint8Array(64);                         // <- your 64-byte r||s signature

const txRaw = encodeTxRaw({ bodyBytes, authInfoBytes, signatures: [signature] });
console.log(signDoc.length, txRaw.length, bytesToHex(txRaw).slice(0, 16));
// base64 of txRaw is the `tx_bytes` you POST to /cosmos/tx/v1beta1/txs
```

## Supported messages (exactly what the code encodes)

Envelope (`cosmos.tx.v1beta1`):

| Function | Protobuf message |
|---|---|
| `encodeTxBody({ messages, memo, timeoutHeight? })` | `TxBody` |
| `encodeAuthInfo({ publicKey, sequence, fee })` | `AuthInfo` with **one** `SignerInfo`, `secp256k1` public key, `SIGN_MODE_DIRECT`; `Fee` with amount, gas limit, optional `payer` / `granter` |
| `encodeSignDoc({ bodyBytes, authInfoBytes, chainId, accountNumber })` | `SignDoc` |
| `encodeTxRaw({ bodyBytes, authInfoBytes, signatures })` | `TxRaw` |
| `encodeAny`, `encodeCosmosCoin`, `encodeSecp256k1PubKey` | `google.protobuf.Any`, `cosmos.base.v1beta1.Coin`, `cosmos.crypto.secp256k1.PubKey` |

Messages:

| Function | Type URL constant | Protobuf message |
|---|---|---|
| `encodeBankMsgSend` | `BANK_MSG_SEND_TYPE_URL` = `/cosmos.bank.v1beta1.MsgSend` | `MsgSend` (bech32 string addresses) |
| `encodeThorMsgSend` | `THOR_MSG_SEND_TYPE_URL` = `/types.MsgSend` | THORChain `MsgSend` (raw 20-byte addresses) |
| `encodeThorMsgDeposit` | `THOR_MSG_DEPOSIT_TYPE_URL` = `/types.MsgDeposit` | THORChain `MsgDeposit` with `common.Coin` / `common.Asset` (flags `synth`, `trade`, `secured`; `decimals`) |

Low-level helpers are exported too: `encodeVarint`, `varintField`, `boolField`,
`bytesField`, `stringField`, `bytesToHex`, and `SIGN_MODE_DIRECT`,
`SECP256K1_PUBKEY_TYPE_URL`. Any other message can be encoded by composing them
and passing the result as `value` of `{ typeUrl, value }`.

THORChain field numbers come from THORNode `proto/thorchain/v1/types/msg_send.proto`,
`msg_deposit.proto` and `common/common.proto`; Cosmos ones from the upstream
cosmos-sdk `.proto` files.

## Limitations

- Encoding only: no decoding, no signing, no hashing, no broadcasting.
- One signer, `secp256k1` public key, `SIGN_MODE_DIRECT` only. No
  `SIGN_MODE_LEGACY_AMINO_JSON`, no `ethsecp256k1`, ed25519 or multisig.
- No validation of addresses, denoms or amounts beyond the 33-byte public key
  length and non-negative varints; the chain validates the rest.
- The THORChain layouts follow the THORNode proto at the time of writing; check
  them against your node version.
- Verified against cosmjs for the Cosmos envelope and `MsgSend`. cosmjs has no
  THORChain types, so those messages are checked against a field-by-field
  reference written with the `cosmjs-types` `BinaryWriter` plus a hand-derived
  byte layout.

## Development

```sh
npm install
npm run typecheck && npm test && npm run build
```

## Security

See [SECURITY.md](SECURITY.md). Report vulnerabilities privately.

---

Maintained by Vexo Wallet — https://vexowallet.com

License: MIT (see [LICENSE](LICENSE)).
