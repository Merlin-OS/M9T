/* Déchiffrement DES (.pcb XZZ) et RC6 (.fz).
 * Aucune clé n'est fournie : l'utilisateur entre la sienne, elle reste sur sa machine.
 */
var SondeCrypt = (function () {
  'use strict';

  // Tables de la norme FIPS PUB 46-3.
  const IP = [58, 50, 42, 34, 26, 18, 10, 2, 60, 52, 44, 36, 28, 20, 12, 4, 62, 54, 46, 38, 30, 22, 14, 6, 64, 56, 48, 40, 32, 24, 16, 8, 57, 49, 41, 33, 25, 17, 9, 1, 59, 51, 43, 35, 27, 19, 11, 3, 61, 53, 45, 37, 29, 21, 13, 5, 63, 55, 47, 39, 31, 23, 15, 7];
  const P = [16, 7, 20, 21, 29, 12, 28, 17, 1, 15, 23, 26, 5, 18, 31, 10, 2, 8, 24, 14, 32, 27, 3, 9, 19, 13, 30, 6, 22, 11, 4, 25];
  const PC1 = [57, 49, 41, 33, 25, 17, 9, 1, 58, 50, 42, 34, 26, 18, 10, 2, 59, 51, 43, 35, 27, 19, 11, 3, 60, 52, 44, 36, 63, 55, 47, 39, 31, 23, 15, 7, 62, 54, 46, 38, 30, 22, 14, 6, 61, 53, 45, 37, 29, 21, 13, 5, 28, 20, 12, 4];
  const PC2 = [14, 17, 11, 24, 1, 5, 3, 28, 15, 6, 21, 10, 23, 19, 12, 4, 26, 8, 16, 7, 27, 20, 13, 2, 41, 52, 31, 37, 47, 55, 30, 40, 51, 45, 33, 48, 44, 49, 39, 56, 34, 53, 46, 42, 50, 36, 29, 32];
  const SHIFTS = [1, 1, 2, 2, 2, 2, 2, 2, 1, 2, 2, 2, 2, 2, 2, 1];
  const S = [
    'e4d12fb83a6c5907 0f74e2d1a6cb9538 41e8d62bfc973a50 fc8249175b3ea06d',
    'f18e6b34972dc05a 3d47f28ec01a69b5 0e7ba4d158c6932f d8a13f42b67c05e9',
    'a09e63f51dc7b428 d709346a285ecbf1 d6498f30b12c5ae7 1ad069874fe3b52c',
    '7de3069a1285bc4f d8b56f03472c1ae9 a690cb7df13e5284 3f06a1d8945bc72e',
    '2c417ab6853fd0e9 eb2c47d150fa3986 421bad78f9c5630e b8c71e2d6f09a453',
    'c1af92680d34e75b af427c9561de0b38 9ef528c3704a1db6 432c95fabe17608d',
    '4b2ef08d3c975a61 d0b7491ae35c2f86 14bdc37eaf680592 6bd814a7950fe23c',
    'd2846fb1a93e50c7 1fd8a374c56b0e92 7b419ce206adf358 21e74a8dfc90356b',
  ].map((s) => s.replace(/ /g, ''));

  let tables = null;

  function prepare() {
    if (tables) return tables;
    const SP = [];
    for (let i = 0; i < 8; i++) {
      const row = new Int32Array(64);
      for (let v = 0; v < 64; v++) {
        const line = ((v >> 4) & 2) | (v & 1);
        const word = parseInt(S[i][line * 16 + ((v >> 1) & 15)], 16) << (28 - 4 * i);
        let out = 0;
        for (let j = 0; j < 32; j++) if ((word >>> (32 - P[j])) & 1) out |= 1 << (31 - j);
        row[v] = out;
      }
      SP.push(row);
    }
    // Permutations initiale et finale, octet par octet.
    const table = (map) => {
      const hi = new Int32Array(2048);
      const lo = new Int32Array(2048);
      for (let j = 0; j < 64; j++) {
        const from = map[j] - 1;
        const byte = from >> 3;
        const mask = 0x80 >> (from & 7);
        for (let v = 0; v < 256; v++) {
          if (!(v & mask)) continue;
          if (j < 32) hi[byte * 256 + v] |= 1 << (31 - j);
          else lo[byte * 256 + v] |= 1 << (63 - j);
        }
      }
      return { hi, lo };
    };
    const FP = new Array(64);
    IP.forEach((from, to) => { FP[from - 1] = to + 1; });
    tables = { SP, ip: table(IP), fp: table(FP) };
    return tables;
  }

  function subkeys(key) {
    const bit = (n) => (key[(n - 1) >> 3] >> (7 - ((n - 1) & 7))) & 1;
    let cd = PC1.map(bit);
    return SHIFTS.map((n) => {
      const c = cd.slice(0, 28);
      const d = cd.slice(28);
      cd = c.slice(n).concat(c.slice(0, n), d.slice(n), d.slice(0, n));
      const k = new Uint8Array(8);
      PC2.forEach((from, i) => { k[(i / 6) | 0] |= cd[from - 1] << (5 - (i % 6)); });
      return k;
    });
  }

  function desDecryptor(key) {
    const { SP, ip, fp } = prepare();
    const keys = subkeys(key).reverse();
    return function decrypt(src) {
      const out = new Uint8Array(src);
      const end = src.length - (src.length % 8);
      for (let at = 0; at < end; at += 8) {
        let l = 0;
        let r = 0;
        for (let i = 0; i < 8; i++) {
          const v = i * 256 + src[at + i];
          l |= ip.hi[v];
          r |= ip.lo[v];
        }
        for (let n = 0; n < 16; n++) {
          const k = keys[n];
          let f = 0;
          for (let i = 0; i < 8; i++) {
            const s = (4 * i + 5) & 31;
            f |= SP[i][(((r << s) | (r >>> (32 - s))) & 63) ^ k[i]];
          }
          const t = l ^ f;
          l = r;
          r = t;
        }
        // Les deux moitiés sont échangées avant la permutation finale.
        let hi = 0;
        let lo = 0;
        for (let i = 0; i < 4; i++) {
          const a = i * 256 + ((r >>> (24 - 8 * i)) & 255);
          const b = (i + 4) * 256 + ((l >>> (24 - 8 * i)) & 255);
          hi |= fp.hi[a] | fp.hi[b];
          lo |= fp.lo[a] | fp.lo[b];
        }
        for (let i = 0; i < 4; i++) {
          out[at + i] = hi >>> (24 - 8 * i);
          out[at + 4 + i] = lo >>> (24 - 8 * i);
        }
      }
      return out;
    };
  }

  const rotl = (a, b) => (a << (b & 31)) | (a >>> ((32 - b) & 31));

  // RC6-32/20 en retour de chiffrement, un octet à la fois.
  function rc6Decrypt(src, key) {
    const out = new Uint8Array(src.length);
    const win = new Uint8Array(16);
    for (let at = 0; at < src.length; at++) {
      const word = (i) => {
        const n = (at + i) & 15;
        return win[n] | (win[(n + 1) & 15] << 8) | (win[(n + 2) & 15] << 16) | (win[(n + 3) & 15] << 24);
      };
      let a = word(0);
      let b = (word(4) + key[0]) | 0;
      let c = word(8);
      let d = (word(12) + key[1]) | 0;
      for (let i = 1; i <= 20; i++) {
        const t = rotl(Math.imul(b, (2 * b + 1) | 0), 5);
        const u = rotl(Math.imul(d, (2 * d + 1) | 0), 5);
        const na = (rotl(a ^ t, u) + key[2 * i]) | 0;
        const nc = (rotl(c ^ u, t) + key[2 * i + 1]) | 0;
        a = b;
        b = nc;
        c = d;
        d = na;
      }
      out[at] = src[at] ^ ((a + key[42]) & 255);
      win[at & 15] = src[at];
    }
    return out;
  }

  // Clés saisies en hexadécimal, avec ou sans 0x, espaces et virgules.
  function readKey(text, kind) {
    const clean = String(text || '').replace(/0x/gi, ' ').trim();
    if (kind === 'xzz') {
      const hex = clean.replace(/[\s:,-]/g, '');
      if (!/^[0-9a-f]{16}$/i.test(hex)) return null;
      return Uint8Array.from(hex.match(/../g), (h) => parseInt(h, 16));
    }
    const list = clean.split(/[^0-9a-f]+/i).filter(Boolean);
    if (list.length !== 44 || list.some((h) => h.length > 8)) return null;
    return Int32Array.from(list, (h) => parseInt(h, 16) | 0);
  }

  // ---------------------------------------------------- PDF sans mot de passe

  function md5(src) {
    const n = src.length;
    const all = new Uint8Array((((n + 8) >> 6) + 1) * 64);
    all.set(src);
    all[n] = 128;
    const view = new DataView(all.buffer);
    view.setUint32(all.length - 8, (n * 8) >>> 0, true);
    view.setUint32(all.length - 4, Math.floor(n / 536870912), true);
    const turn = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
    let [a, b, c, d] = [0x67452301, 0xefcdab89 | 0, 0x98badcfe | 0, 0x10325476];
    for (let at = 0; at < all.length; at += 64) {
      const old = [a, b, c, d];
      for (let i = 0; i < 64; i++) {
        const k = i >> 4;
        const f = k === 0 ? (b & c) | (~b & d) : k === 1 ? (d & b) | (~d & c) : k === 2 ? b ^ c ^ d : c ^ (b | ~d);
        const g = [i, 5 * i + 1, 3 * i + 5, 7 * i][k] & 15;
        const sum = (a + f + Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296) + view.getInt32(at + g * 4, true)) | 0;
        const r = turn[k * 4 + (i & 3)];
        [a, d, c, b] = [d, c, b, (b + ((sum << r) | (sum >>> (32 - r)))) | 0];
      }
      a = (a + old[0]) | 0;
      b = (b + old[1]) | 0;
      c = (c + old[2]) | 0;
      d = (d + old[3]) | 0;
    }
    const out = new Uint8Array(16);
    [a, b, c, d].forEach((v, i) => new DataView(out.buffer).setInt32(i * 4, v, true));
    return out;
  }

  function rc4(key, src) {
    const s = Uint8Array.from({ length: 256 }, (v, i) => i);
    for (let i = 0, j = 0; i < 256; i++) {
      j = (j + s[i] + key[i % key.length]) & 255;
      [s[i], s[j]] = [s[j], s[i]];
    }
    const out = new Uint8Array(src.length);
    for (let n = 0, i = 0, j = 0; n < src.length; n++) {
      i = (i + 1) & 255;
      j = (j + s[i]) & 255;
      [s[i], s[j]] = [s[j], s[i]];
      out[n] = src[n] ^ s[(s[i] + s[j]) & 255];
    }
    return out;
  }

  // AES-128 en chaîne : les 16 premiers octets sont le point de départ.
  let aesBox = null;
  const twice = (x) => ((x << 1) ^ (x & 128 ? 27 : 0)) & 255;
  function aesTables() {
    const s = new Uint8Array(256);
    const back = new Uint8Array(256);
    let p = 1, q = 1;
    do {
      p ^= twice(p);
      q ^= q << 1;
      q ^= q << 2;
      q ^= q << 4;
      q &= 255;
      if (q & 128) q ^= 9;
      const x = q ^ (q << 1 | q >> 7) ^ (q << 2 | q >> 6) ^ (q << 3 | q >> 5) ^ (q << 4 | q >> 4);
      s[p] = (x ^ 99) & 255;
    } while (p !== 1);
    s[0] = 99;
    const by = [9, 11, 13, 14].map(() => new Uint8Array(256));
    for (let i = 0; i < 256; i++) {
      back[s[i]] = i;
      const two = twice(i), four = twice(two), eight = twice(four);
      by[0][i] = eight ^ i;
      by[1][i] = eight ^ two ^ i;
      by[2][i] = eight ^ four ^ i;
      by[3][i] = eight ^ four ^ two;
    }
    return { s, back, by };
  }
  function aesDecrypt(key, src) {
    aesBox = aesBox || aesTables();
    const { s, back, by: [n9, n11, n13, n14] } = aesBox;
    const w = new Uint8Array(176);
    w.set(key);
    for (let i = 16, rc = 1; i < 176; i += 4) {
      let t = [w[i - 4], w[i - 3], w[i - 2], w[i - 1]];
      if (i % 16 === 0) {
        t = [s[t[1]] ^ rc, s[t[2]], s[t[3]], s[t[0]]];
        rc = twice(rc);
      }
      for (let k = 0; k < 4; k++) w[i + k] = w[i + k - 16] ^ t[k];
    }
    const size = src.length - (src.length % 16) - 16;
    if (size <= 0) return new Uint8Array(0);
    const out = new Uint8Array(size);
    const a = new Uint8Array(16);
    const b = new Uint8Array(16);
    for (let at = 0; at < size; at += 16) {
      for (let i = 0; i < 16; i++) a[i] = src[at + 16 + i] ^ w[160 + i];
      for (let round = 9; ; round--) {
        for (let i = 0; i < 16; i++) b[(i + 4 * (i & 3)) & 15] = back[a[i]];
        for (let i = 0; i < 16; i++) b[i] ^= w[round * 16 + i];
        if (!round) break;
        for (let i = 0; i < 16; i += 4) {
          const [p, q, r, t] = [b[i], b[i + 1], b[i + 2], b[i + 3]];
          a[i] = n14[p] ^ n11[q] ^ n13[r] ^ n9[t];
          a[i + 1] = n9[p] ^ n14[q] ^ n11[r] ^ n13[t];
          a[i + 2] = n13[p] ^ n9[q] ^ n14[r] ^ n11[t];
          a[i + 3] = n11[p] ^ n13[q] ^ n9[r] ^ n14[t];
        }
      }
      for (let i = 0; i < 16; i++) out[at + i] = b[i] ^ src[at + i];
    }
    const pad = out[size - 1];
    return pad >= 1 && pad <= 16 ? out.subarray(0, size - pad) : out;
  }

  // Beaucoup de PDF sont chiffrés mais s'ouvrent sans mot de passe : la clé se calcule alors
  // avec ce que contient le fichier. Rend null s'il faut un mot de passe.
  const BLANK = Uint8Array.from('28bf4e5e4e758a4164004e56fffa01082e2e00b6d0683e802f0ca9fe6453697a'.match(/../g), (x) => parseInt(x, 16));
  function pdfKey({ R, V, O, U, P, id, length, metadata }) {
    const size = V === 1 ? 5 : (length || 40) >> 3;
    const join = (...list) => Uint8Array.from(list.flatMap((x) => [...x]));
    let key = md5(join(BLANK, O.subarray(0, 32), [P & 255, (P >> 8) & 255, (P >> 16) & 255, (P >> 24) & 255], id, R >= 4 && metadata === false ? [255, 255, 255, 255] : []));
    if (R >= 3) for (let i = 0; i < 50; i++) key = md5(key.subarray(0, size));
    key = key.slice(0, size);
    let check = R === 2 ? rc4(key, BLANK) : md5(join(BLANK, id));
    if (R >= 3) for (let i = 0; i < 20; i++) check = rc4(key.map((x) => x ^ i), check);
    for (let i = 0; i < (R === 2 ? 32 : 16); i++) if (check[i] !== U[i]) return null;
    return key;
  }

  return { desDecryptor, rc6Decrypt, readKey, md5, rc4, aesDecrypt, pdfKey };
})();
