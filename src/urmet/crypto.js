// -----------------------------------------------------------------------------
// Decoding of the Urmet cloud "sipdata" payload.
//
// The cloud returns the SIP account of the CallMe user as a base64 blob: a
// repeating 32-byte XOR whose per-blob key is appended to the ciphertext,
// itself masked with a fixed public key of the scheme. Only that small-payload
// form exists on the sipdata path (a few hundred bytes).
// -----------------------------------------------------------------------------

const KEY_SIZE = 32;

// Fixed mask of the per-blob key (a constant of the scheme, not a secret).
const MASK = Buffer.from([
  0x19, 0x22, 0xf2, 0xb9, 0x66, 0x16, 0xf1, 0x90, 0x00, 0xff, 0xff, 0xa9, 0x61, 0x44, 0x4f, 0x8b,
  0xe5, 0x3f, 0xf6, 0x23, 0x9b, 0xd7, 0xe0, 0x74, 0xca, 0x7f, 0xec, 0x47, 0x37, 0xaf, 0xc0, 0xe8,
]);

// Past this size the scheme embeds the key mid-stream: never seen on sipdata,
// refused loudly rather than decoded wrong.
const MAX_BLOB_SIZE = 1_498_752 + KEY_SIZE;

function xorWithKey(data, key) {
  const out = Buffer.alloc(data.length);
  for (let i = 0; i < data.length; i += 1) {
    out[i] = data[i] ^ key[i % KEY_SIZE];
  }
  return out;
}

/**
 * Decode an Urmet blob (Buffer) into its plain bytes.
 * @param {Buffer} blob
 * @returns {Buffer}
 */
export function decodeUrmetBlob(blob) {
  if (blob.length === 0) {
    return Buffer.alloc(0);
  }
  if (blob.length < KEY_SIZE) {
    throw new Error('Urmet payload shorter than its key');
  }
  if (blob.length >= MAX_BLOB_SIZE) {
    throw new Error('Urmet payload too large');
  }
  const body = blob.subarray(0, blob.length - KEY_SIZE);
  const key = xorWithKey(blob.subarray(blob.length - KEY_SIZE), MASK);
  return xorWithKey(body, key);
}

/**
 * The inverse of decodeUrmetBlob, with a given per-blob key: used by the
 * tests to build realistic cloud answers.
 * @param {Buffer} plain
 * @param {Buffer} key 32 bytes
 */
export function encodeUrmetBlob(plain, key) {
  return Buffer.concat([xorWithKey(plain, key), xorWithKey(key, MASK)]);
}
