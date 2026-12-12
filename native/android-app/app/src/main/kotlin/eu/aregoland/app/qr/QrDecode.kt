package eu.aregoland.app.qr

/**
 * The app's own QR reader, part 1: module matrix -> text (ISO/IEC 18004;
 * cover 4477) — the web's `qr-decode.ts` (992b) line by line. Together with
 * [QrDetect] (picture -> matrix) it reads what [QrEncode] writes. Plain
 * arithmetic, no Android class and no library.
 *
 * The standard tables come ON PURPOSE from [QrEncode] instead of a second
 * copy: generator and reader count with the same numbers. A copied table that
 * differs in one spot is the classic silent fault — a code that can be
 * written but not read.
 *
 * Steps (the standard ones, exactly backwards):
 *  1. Read the format information (BCH-corrected) -> error level + mask.
 *  2. Undo the mask (XOR is its own inverse).
 *  3. Read the modules in zigzag as codewords.
 *  4. Undo the interleaving -> blocks, Reed-Solomon correction per block.
 *  5. Split the bit stream: mode indicator + length + data -> text.
 */
object QrDecode {

    // ── GF(256) with tables ────────────────────────────────────────────────
    // The same primitive polynomial as the generator (0x11D). Unlike the
    // generator the reader also divides — log tables pay off for that.

    private val GF_EXP = IntArray(512)
    private val GF_LOG = IntArray(256)

    init {
        var x = 1
        for (i in 0 until 255) {
            GF_EXP[i] = x
            GF_LOG[x] = i
            x = x shl 1
            if ((x and 0x100) != 0) x = x xor 0x11d
        }
        for (i in 255 until 512) GF_EXP[i] = GF_EXP[i - 255]
    }

    /** TS `gfMul`. */
    private fun gfMul(a: Int, b: Int): Int {
        if (a == 0 || b == 0) return 0
        return GF_EXP[GF_LOG[a] + GF_LOG[b]]
    }

    /** TS `gfDiv`; throws on division by zero like the TS. */
    private fun gfDiv(a: Int, b: Int): Int {
        if (b == 0) throw ArithmeticException("QR: division by zero in the Galois field")
        if (a == 0) return 0
        return GF_EXP[GF_LOG[a] + 255 - GF_LOG[b]]
    }

    /** Evaluate a polynomial; [poly] is descending (index 0 = highest degree) — TS `gfPolyEval`. */
    private fun gfPolyEval(poly: IntArray, x: Int): Int {
        var y = 0
        for (i in poly.indices) y = gfMul(y, x) xor poly[i]
        return y
    }

    // ── Reed-Solomon correction ────────────────────────────────────────────
    // Berlekamp-Massey (error locator) -> Chien search (where) -> Forney (how
    // much). The generator roots are a^0 … a^(n-1) (see rsDivisor in
    // QrEncode), so syndromes and Forney run over exactly that series.

    /** Syndromes; all zero = no errors. Ascending: syn[i] = block(a^i) — TS `syndromes`. */
    private fun syndromes(block: IntArray, ecLen: Int): IntArray {
        val out = IntArray(ecLen)
        for (i in 0 until ecLen) out[i] = gfPolyEval(block, GF_EXP[i])
        return out
    }

    /** Error locator polynomial (ascending: index = degree) — TS `berlekampMassey`. */
    private fun berlekampMassey(syn: IntArray, ecLen: Int): IntArray {
        var lambda = arrayListOf(1)
        var prev = arrayListOf(1)
        var l = 0
        var m = 1
        var b = 1
        for (n in 0 until ecLen) {
            var delta = syn[n]
            // TS `lambda[i] ?? 0`: a missing coefficient counts as zero.
            for (i in 1..l) delta = delta xor gfMul(lambda.getOrElse(i) { 0 }, syn.getOrElse(n - i) { 0 })
            if (delta == 0) {
                m++
                continue
            }
            val scale = gfDiv(delta, b)
            val shifted = ArrayList(lambda)
            for (i in prev.indices) {
                val at = i + m
                while (shifted.size <= at) shifted.add(0)
                shifted[at] = shifted[at] xor gfMul(scale, prev[i])
            }
            if (2 * l <= n) {
                val old = lambda
                lambda = shifted
                prev = old
                b = delta
                l = n + 1 - l
                m = 1
            } else {
                lambda = shifted
                m++
            }
        }
        return lambda.toIntArray()
    }

    /**
     * Corrects a block in place — TS `correctBlock`. false = too many errors;
     * this picture fails and the next camera frame tries again.
     */
    private fun correctBlock(block: IntArray, ecLen: Int): Boolean {
        val syn = syndromes(block, ecLen)
        if (syn.all { it == 0 }) return true

        val lambda = berlekampMassey(syn, ecLen)
        val errorCount = lambda.size - 1
        if (errorCount <= 0 || errorCount > ecLen / 2.0) return false

        // Chien search: roots of lambda -> error positions.
        val positions = ArrayList<Int>()
        for (i in block.indices) {
            // Position i (counted from the end) belongs to X = a^i; test lambda(X^-1).
            var sum = 0
            val xInv = GF_EXP[(255 - i % 255) % 255]
            var power = 1
            for (d in lambda.indices) {
                sum = sum xor gfMul(lambda[d], power)
                power = gfMul(power, xInv)
            }
            if (sum == 0) positions.add(i)
        }
        if (positions.size != errorCount) return false

        // Error evaluator omega = (S * lambda) mod x^ecLen (both ascending).
        val omega = IntArray(ecLen)
        for (i in 0 until ecLen) {
            var sum = 0
            var j = 0
            while (j <= i && j < lambda.size) {
                sum = sum xor gfMul(syn[i - j], lambda[j])
                j++
            }
            omega[i] = sum
        }

        // Forney: magnitude = X * omega(X^-1) / lambda'(X^-1); in GF(2^m) the
        // derivative keeps only the odd degrees.
        for (pos in positions) {
            val x = GF_EXP[pos % 255]
            val xInv = GF_EXP[(255 - (pos % 255)) % 255]

            var omegaAt = 0
            var power = 1
            for (d in omega.indices) {
                omegaAt = omegaAt xor gfMul(omega[d], power)
                power = gfMul(power, xInv)
            }

            var derivAt = 0
            val invPow = (255 - (pos % 255)) % 255
            var d = 1
            while (d < lambda.size) {
                derivAt = derivAt xor gfMul(lambda[d], GF_EXP[((d - 1) * invPow) % 255])
                d += 2
            }
            if (derivAt == 0) return false

            val magnitude = gfMul(x, gfDiv(omegaAt, derivAt))
            val index = block.size - 1 - pos
            if (index < 0 || index >= block.size) return false
            block[index] = block[index] xor magnitude
        }

        // Counter-check: after correction all syndromes must be zero, so a
        // miscorrection never passes as success.
        return syndromes(block, ecLen).all { it == 0 }
    }

    // ── format information ─────────────────────────────────────────────────

    /** The 32 valid 15-bit format words (5 data bits + BCH + mask) — TS `FORMAT_WORDS`. */
    private val FORMAT_WORDS = IntArray(32).also { out ->
        for (data in 0 until 32) {
            var rem = data
            for (i in 0 until 10) rem = (rem shl 1) xor ((rem ushr 9) * 0x537)
            out[data] = ((data shl 10) or rem) xor 0x5412
        }
    }

    /** Error level by its two format bits — TS `ECL_BY_FORMAT_BITS`, from [QrEncode.Ecl]. */
    private fun eclByFormatBits(bits: Int): QrEncode.Ecl? =
        QrEncode.Ecl.values().firstOrNull { it.formatBits == bits }

    /** TS `bitCount`. */
    private fun bitCount(value: Int): Int {
        var n = value
        var c = 0
        while (n != 0) {
            n = n and (n - 1)
            c++
        }
        return c
    }

    private class Format(val ecl: QrEncode.Ecl, val mask: Int)

    /** Nearest valid format word (up to 3 bit errors); null = unreadable — TS `decodeFormatWord`. */
    private fun decodeFormatWord(raw: Int): Format? {
        var bestDist = 32
        var bestData = -1
        for (data in 0 until 32) {
            val dist = bitCount(raw xor FORMAT_WORDS[data])
            if (dist < bestDist) {
                bestDist = dist
                bestData = data
            } else if (dist == bestDist) {
                bestData = -1 // two equally near candidates — not unique
            }
        }
        if (bestDist > 3 || bestData < 0) return null
        val ecl = eclByFormatBits(bestData shr 3) ?: return null
        return Format(ecl, bestData and 7)
    }

    /** Reads both copies of the format information, takes the first readable — TS `readFormatInfo`. */
    private fun readFormatInfo(m: Array<BooleanArray>): Format? {
        val size = m.size
        fun bit(r: Int, c: Int) = if (m[r][c]) 1 else 0

        // Copy 1 — column 8 (top) + row 8, mirroring drawFormatBits.
        var one = 0
        for (i in 0..5) one = one or (bit(i, 8) shl i)
        one = one or (bit(7, 8) shl 6)
        one = one or (bit(8, 8) shl 7)
        one = one or (bit(8, 7) shl 8)
        for (i in 9 until 15) one = one or (bit(8, 14 - i) shl i)

        // Copy 2 — row 8 (right) + column 8 (bottom).
        var two = 0
        for (i in 0 until 8) two = two or (bit(8, size - 1 - i) shl i)
        for (i in 8 until 15) two = two or (bit(size - 15 + i, 8) shl i)

        return decodeFormatWord(one) ?: decodeFormatWord(two)
    }

    // ── codewords from the matrix ──────────────────────────────────────────

    /** Zigzag read — the inverse of drawCodewords; TS `readCodewords`. */
    private fun readCodewords(m: Array<BooleanArray>, isFunction: Array<BooleanArray>, count: Int): IntArray {
        val size = m.size
        val out = IntArray(count)
        var i = 0
        var right = size - 1
        while (right >= 1) {
            if (right == 6) right = 5 // skip the timing column
            for (vert in 0 until size) {
                for (j in 0 until 2) {
                    val x = right - j
                    val upward = ((right + 1) and 2) == 0
                    val y = if (upward) size - 1 - vert else vert
                    if (!isFunction[y][x] && i < count * 8) {
                        if (m[y][x]) out[i ushr 3] = out[i ushr 3] or (0x80 ushr (i and 7))
                        i++
                    }
                }
            }
            right -= 2
        }
        return out
    }

    /**
     * Undo the interleaving and correct each block — the inverse of
     * interleave; TS `deinterleaveAndCorrect`. Returns the pure data
     * codewords in order, or null.
     */
    private fun deinterleaveAndCorrect(raw: IntArray, version: Int, ecl: QrEncode.Ecl): IntArray? {
        val numBlocks = QrEncode.NUM_EC_BLOCKS[ecl.index][version]
        val eccLen = QrEncode.ECC_CODEWORDS_PER_BLOCK[ecl.index][version]
        val rawCodewords = QrEncode.rawDataModules(version) / 8
        val numShortBlocks = numBlocks - (rawCodewords % numBlocks)
        val shortBlockLen = rawCodewords / numBlocks
        val shortDataLen = shortBlockLen - eccLen

        // Blocks at their final size (short blocks one codeword less).
        val blocks = Array(numBlocks) { b -> IntArray(shortBlockLen + (if (b < numShortBlocks) 0 else 1)) }

        // Put back column by column, in the interleaving order including the
        // gap the short blocks leave at the last data column. Each block has
        // its OWN write cursor: in a short block the EC words after the gap
        // move one place forward.
        val cursor = IntArray(numBlocks)
        var idx = 0
        for (i in 0..shortBlockLen) {
            for (b in 0 until numBlocks) {
                if (i == shortDataLen && b < numShortBlocks) continue // gap
                if (cursor[b] >= blocks[b].size) continue
                if (idx >= raw.size) return null
                blocks[b][cursor[b]++] = raw[idx++]
            }
        }

        val data = ArrayList<Int>()
        for (b in 0 until numBlocks) {
            if (!correctBlock(blocks[b], eccLen)) return null
            val dataLen = blocks[b].size - eccLen
            for (i in 0 until dataLen) data.add(blocks[b][i])
        }
        return data.toIntArray()
    }

    // ── bit stream -> text ─────────────────────────────────────────────────

    private const val ALNUM_CHARS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:"

    /**
     * One alphanumeric character. An index past the table gives the text
     * "undefined", exactly what the TS string concatenation of an undefined
     * array element yields — kept so both read the same corrupt input alike.
     */
    private fun alnum(i: Int): String = if (i < ALNUM_CHARS.length) ALNUM_CHARS[i].toString() else "undefined"

    /** Thrown when the bit stream runs out (TS `BitReader.read` error). */
    private class ShortBits : RuntimeException("QR: bit stream too short")

    /** Reads big-endian bit fields from the data codewords — TS `BitReader`. */
    private class BitReader(private val bytes: IntArray) {
        private var pos = 0
        val remaining: Int get() = bytes.size * 8 - pos
        fun read(n: Int): Int {
            if (n > remaining) throw ShortBits()
            var v = 0
            for (i in 0 until n) {
                v = (v shl 1) or ((bytes[pos ushr 3] ushr (7 - (pos and 7))) and 1)
                pos++
            }
            return v
        }
    }

    /** Width of the length field per mode and version class (ISO/IEC 18004 table 3) — TS `countBits`. */
    private fun countBits(mode: Int, ver: Int): Int {
        val group = if (ver <= 9) 0 else if (ver <= 26) 1 else 2
        return when (mode) {
            1 -> intArrayOf(10, 12, 14)[group] // numeric
            2 -> intArrayOf(9, 11, 13)[group] // alphanumeric
            4 -> intArrayOf(8, 16, 16)[group] // byte
            8 -> intArrayOf(8, 10, 12)[group] // kanji
            else -> 0
        }
    }

    /**
     * UTF-8 as WHATWG `new TextDecoder("utf-8").decode(...)` does it: a
     * leading byte order mark is dropped, malformed sequences become U+FFFD.
     */
    private fun utf8(bytes: List<Int>): String {
        var start = 0
        if (bytes.size >= 3 && bytes[0] == 0xEF && bytes[1] == 0xBB && bytes[2] == 0xBF) start = 3
        val arr = ByteArray(bytes.size - start) { bytes[start + it].toByte() }
        return String(arr, Charsets.UTF_8)
    }

    /**
     * Splits the data codewords into segments — TS `decodeSegments`. Numeric,
     * alphanumeric, byte (UTF-8) and ECI (skipped — byte data is always read
     * as UTF-8, the way our generator writes it). Kanji and unknown modes end
     * the read with null instead of gibberish.
     */
    private fun decodeSegments(data: IntArray, version: Int): String? {
        val br = BitReader(data)
        val bytes = ArrayList<Int>()
        val text = StringBuilder()

        /** Append the byte buffer as UTF-8 (byte segments may follow each other). */
        fun flushBytes() {
            if (bytes.isEmpty()) return
            text.append(utf8(bytes))
            bytes.clear()
        }

        try {
            while (true) {
                if (br.remaining < 4) break // the rest is padding
                val mode = br.read(4)
                if (mode == 0) break // terminator

                if (mode == 7) {
                    // ECI — charset designator. Read past it and stay with UTF-8.
                    val first = br.read(8)
                    if ((first and 0x80) != 0) br.read(if ((first and 0x40) == 0) 8 else 16)
                    continue
                }

                val n = countBits(mode, version)
                if (n == 0) return null // unknown mode
                val count = br.read(n)

                if (mode == 4) {
                    for (i in 0 until count) bytes.add(br.read(8))
                    continue
                }

                flushBytes()
                if (mode == 1) {
                    var i = 0
                    while (i + 3 <= count) {
                        text.append(br.read(10).toString().padStart(3, '0'))
                        i += 3
                    }
                    if (count - i == 2) text.append(br.read(7).toString().padStart(2, '0'))
                    else if (count - i == 1) text.append(br.read(4).toString())
                } else if (mode == 2) {
                    var i = 0
                    while (i + 2 <= count) {
                        val pair = br.read(11)
                        text.append(alnum(pair / 45)).append(alnum(pair % 45))
                        i += 2
                    }
                    if (count - i == 1) text.append(alnum(br.read(6)))
                } else {
                    return null // kanji, structured append, FNC1 — not used by us
                }
            }
        } catch (e: ShortBits) {
            // Truncated bit stream: what was read so far is usable, as long as
            // there is anything at all.
            flushBytes()
            return if (text.isNotEmpty()) text.toString() else null
        }

        flushBytes()
        return text.toString()
    }

    // ── public entry ───────────────────────────────────────────────────────

    /**
     * Reads a QR module matrix (`true` = dark, square, no quiet zone) and
     * returns the text — or null when it is not readable. Leaves [matrix]
     * unchanged. TS `decodeQrMatrix`.
     */
    fun decodeMatrix(matrix: Array<BooleanArray>): String? {
        val size = matrix.size
        if (size < 21 || size % 4 != 1) return null
        val version = (size - 17) / 4
        if (version < QrEncode.MIN_VERSION || version > QrEncode.MAX_VERSION) return null
        if (matrix.any { it.size != size }) return null

        val format = readFormatInfo(matrix) ?: return null

        val isFunction = QrEncode.functionModuleMap(version)
        // Undo the mask — XOR is its own inverse, so the generator's function
        // does it. On a copy, so the caller keeps its matrix.
        val working = Array(size) { matrix[it].copyOf() }
        QrEncode.applyMask(working, isFunction, format.mask)

        val rawCodewords = QrEncode.rawDataModules(version) / 8
        val raw = readCodewords(working, isFunction, rawCodewords)
        val data = deinterleaveAndCorrect(raw, version, format.ecl) ?: return null

        return decodeSegments(data, version)
    }

    /**
     * The full way from a tight grayscale picture (`width * height` bytes,
     * e.g. [QrDetect.fromLuma] of the camera's Y plane) to text — TS
     * `decodeQrFromImage` after its `toGrayscale` step. null when this
     * picture holds no readable code; the next frame tries again. The caller
     * gets the right text or null, never something half-read (see the
     * counter-check in [correctBlock]).
     */
    fun decodeGray(gray: ByteArray, width: Int, height: Int): String? {
        if (width < 21 || height < 21) return null
        val image = QrDetect.binarize(gray, width, height)
        for (matrix in QrDetect.detectMatrices(image)) {
            val text = decodeMatrix(matrix)
            if (text != null) return text
        }
        return null
    }
}
