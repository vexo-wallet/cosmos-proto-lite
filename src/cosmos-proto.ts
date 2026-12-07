/**
 * Minimal protobuf (proto3) wire encoder for Cosmos SDK transactions.
 *
 * Cosmos SDK ≥ 0.47 only accepts protobuf `TxRaw` bytes on
 * `POST /cosmos/tx/v1beta1/txs`; the legacy Amino-JSON `StdTx` body is gone.
 * This module hand-encodes the handful of messages a wallet needs — no
 * protobufjs, no generated code — so it stays dependency-free.
 *
 * Wire format recap: every field is `key || payload` where
 * `key = (fieldNumber << 3) | wireType`. Varint (wire type 0) for integers
 * and enums, length-delimited (wire type 2) for strings, bytes and nested
 * messages. proto3 omits fields holding their default value; we do the same
 * so our bytes match what protobufjs / cosmjs would produce for the same
 * message (see the cross-check tests).
 *
 * Field numbers are taken from the upstream .proto definitions:
 *   - cosmos/base/v1beta1/coin.proto, cosmos/tx/v1beta1/tx.proto,
 *     cosmos/tx/signing/v1beta1/signing.proto, cosmos/crypto/secp256k1/keys.proto
 *   - THORNode `proto/thorchain/v1/types/msg_send.proto`,
 *     `msg_deposit.proto` and `common/common.proto` (package `types` / `common`).
 */

const WIRE_VARINT = 0;
const WIRE_LEN = 2;

/** SIGN_MODE_DIRECT from cosmos.tx.signing.v1beta1.SignMode. */
export const SIGN_MODE_DIRECT = 1;

export const SECP256K1_PUBKEY_TYPE_URL = '/cosmos.crypto.secp256k1.PubKey';
export const BANK_MSG_SEND_TYPE_URL = '/cosmos.bank.v1beta1.MsgSend';
export const THOR_MSG_SEND_TYPE_URL = '/types.MsgSend';
export const THOR_MSG_DEPOSIT_TYPE_URL = '/types.MsgDeposit';

export type CosmosCoin = Readonly<{ denom: string; amount: string }>;
export type ProtoAny = Readonly<{ typeUrl: string; value: Uint8Array }>;

export type ThorAsset = Readonly<{
  chain: string;
  symbol: string;
  ticker: string;
  synth?: boolean;
  trade?: boolean;
  secured?: boolean;
}>;

export type ThorCoin = Readonly<{ asset: ThorAsset; amount: string; decimals?: number }>;

/** Unsigned varint (uint64 range, so bigint in and out). */
export function encodeVarint(value: bigint | number): Uint8Array {
  let v = typeof value === 'bigint' ? value : BigInt(value);
  if (v < 0n) throw new Error(`protobuf varint must be non-negative, got ${v}`);
  const out: number[] = [];
  while (v > 0x7fn) {
    out.push(Number(v & 0x7fn) | 0x80);
    v >>= 7n;
  }
  out.push(Number(v));
  return Uint8Array.from(out);
}

function concat(parts: readonly Uint8Array[]): Uint8Array {
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

function key(field: number, wire: number): Uint8Array {
  return encodeVarint((field << 3) | wire);
}

/** Varint field; omitted when zero (proto3 default). */
export function varintField(field: number, value: bigint | number): Uint8Array {
  const v = typeof value === 'bigint' ? value : BigInt(value);
  if (v === 0n) return new Uint8Array(0);
  return concat([key(field, WIRE_VARINT), encodeVarint(v)]);
}

/** Bool field; omitted when false. */
export function boolField(field: number, value: boolean | undefined): Uint8Array {
  return value ? varintField(field, 1) : new Uint8Array(0);
}

/** Length-delimited field (bytes / nested message); omitted when empty. */
export function bytesField(field: number, value: Uint8Array): Uint8Array {
  if (value.length === 0) return new Uint8Array(0);
  return concat([key(field, WIRE_LEN), encodeVarint(value.length), value]);
}

/** String field (UTF-8); omitted when empty. */
export function stringField(field: number, value: string): Uint8Array {
  return bytesField(field, new TextEncoder().encode(value));
}

/** Repeated length-delimited field: one key per element, in order. */
function repeatedBytes(field: number, values: readonly Uint8Array[]): Uint8Array {
  return concat(values.map((v) => concat([key(field, WIRE_LEN), encodeVarint(v.length), v])));
}

// ─── cosmos.base.v1beta1.Coin ───

export function encodeCosmosCoin(coin: CosmosCoin): Uint8Array {
  return concat([stringField(1, coin.denom), stringField(2, coin.amount)]);
}

// ─── google.protobuf.Any ───

export function encodeAny(any: ProtoAny): Uint8Array {
  return concat([stringField(1, any.typeUrl), bytesField(2, any.value)]);
}

// ─── cosmos.tx.v1beta1.TxBody ───

export function encodeTxBody(body: Readonly<{ messages: readonly ProtoAny[]; memo: string; timeoutHeight?: bigint }>): Uint8Array {
  return concat([
    repeatedBytes(1, body.messages.map(encodeAny)),
    stringField(2, body.memo),
    varintField(3, body.timeoutHeight ?? 0n),
  ]);
}

// ─── cosmos.crypto.secp256k1.PubKey ───

export function encodeSecp256k1PubKey(compressed33: Uint8Array): Uint8Array {
  if (compressed33.length !== 33) {
    throw new Error(`secp256k1 public key must be 33 bytes, got ${compressed33.length}`);
  }
  return bytesField(1, compressed33);
}

// ─── cosmos.tx.v1beta1.AuthInfo (single secp256k1 signer, SIGN_MODE_DIRECT) ───

export type AuthInfoParams = Readonly<{
  publicKey: Uint8Array;
  sequence: bigint | number;
  fee: Readonly<{ amount: readonly CosmosCoin[]; gasLimit: bigint | number; payer?: string; granter?: string }>;
}>;

export function encodeAuthInfo(params: AuthInfoParams): Uint8Array {
  const pubKeyAny = encodeAny({ typeUrl: SECP256K1_PUBKEY_TYPE_URL, value: encodeSecp256k1PubKey(params.publicKey) });
  // ModeInfo { single: Single { mode } }
  const modeInfo = bytesField(1, varintField(1, SIGN_MODE_DIRECT));
  const signerInfo = concat([bytesField(1, pubKeyAny), bytesField(2, modeInfo), varintField(3, params.sequence)]);
  const fee = concat([
    repeatedBytes(1, params.fee.amount.map(encodeCosmosCoin)),
    varintField(2, params.fee.gasLimit),
    stringField(3, params.fee.payer ?? ''),
    stringField(4, params.fee.granter ?? ''),
  ]);
  return concat([bytesField(1, signerInfo), bytesField(2, fee)]);
}

// ─── cosmos.tx.v1beta1.SignDoc ───

export function encodeSignDoc(doc: Readonly<{ bodyBytes: Uint8Array; authInfoBytes: Uint8Array; chainId: string; accountNumber: bigint | number }>): Uint8Array {
  return concat([
    bytesField(1, doc.bodyBytes),
    bytesField(2, doc.authInfoBytes),
    stringField(3, doc.chainId),
    varintField(4, doc.accountNumber),
  ]);
}

// ─── cosmos.tx.v1beta1.TxRaw ───

export function encodeTxRaw(tx: Readonly<{ bodyBytes: Uint8Array; authInfoBytes: Uint8Array; signatures: readonly Uint8Array[] }>): Uint8Array {
  return concat([
    bytesField(1, tx.bodyBytes),
    bytesField(2, tx.authInfoBytes),
    repeatedBytes(3, tx.signatures),
  ]);
}

// ─── cosmos.bank.v1beta1.MsgSend ───

/** The standard Cosmos SDK bank send. Addresses are bech32 strings here. */
export function encodeBankMsgSend(msg: Readonly<{ fromAddress: string; toAddress: string; amount: readonly CosmosCoin[] }>): Uint8Array {
  return concat([
    stringField(1, msg.fromAddress),
    stringField(2, msg.toAddress),
    repeatedBytes(3, msg.amount.map(encodeCosmosCoin)),
  ]);
}

// ─── THORChain: types.MsgSend ───

/**
 * THORChain's own bank-send message (`/types.MsgSend`). The node rejects the
 * generic `/cosmos.bank.v1beta1.MsgSend` (`BankSendEnabled = 0`), so every
 * RUNE transfer goes through this one. Addresses are the raw 20-byte
 * account ids, not bech32 strings.
 */
export function encodeThorMsgSend(msg: Readonly<{ fromAddress: Uint8Array; toAddress: Uint8Array; amount: readonly CosmosCoin[] }>): Uint8Array {
  return concat([
    bytesField(1, msg.fromAddress),
    bytesField(2, msg.toAddress),
    repeatedBytes(3, msg.amount.map(encodeCosmosCoin)),
  ]);
}

// ─── THORChain: common.Asset / common.Coin / types.MsgDeposit ───

export function encodeThorAsset(asset: ThorAsset): Uint8Array {
  return concat([
    stringField(1, asset.chain),
    stringField(2, asset.symbol),
    stringField(3, asset.ticker),
    boolField(4, asset.synth),
    boolField(5, asset.trade),
    boolField(6, asset.secured),
  ]);
}

export function encodeThorCoin(coin: ThorCoin): Uint8Array {
  return concat([
    bytesField(1, encodeThorAsset(coin.asset)),
    stringField(2, coin.amount),
    varintField(3, coin.decimals ?? 0),
  ]);
}

/**
 * `/types.MsgDeposit` — a deposit into the THORChain protocol itself. There
 * is no recipient: the `memo` carries the instruction (swap, add liquidity,
 * THORName registration `~:name:chain:address:owner`, …). `signer` is the
 * raw 20-byte account id of the depositor.
 */
export function encodeThorMsgDeposit(msg: Readonly<{ coins: readonly ThorCoin[]; memo: string; signer: Uint8Array }>): Uint8Array {
  return concat([
    repeatedBytes(1, msg.coins.map(encodeThorCoin)),
    stringField(2, msg.memo),
    bytesField(3, msg.signer),
  ]);
}

export function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (const b of bytes) out += b.toString(16).padStart(2, '0');
  return out;
}
