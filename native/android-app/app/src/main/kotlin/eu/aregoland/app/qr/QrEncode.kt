package eu.aregoland.app.qr

/**
 * The app's own QR generator (ISO/IEC 18004; cover 4477dh) — the web's
 * `qr-encode.ts` (604a) line by line: byte/UTF-8 mode, versions 1–40, all
 * four error-correction levels, the best of the eight masks by penalty
 * points. Plain arithmetic, no Android class and no library (rule 24), so it
 * draws the same matrix as the web for the same text. `true` = dark module.
 */
object QrEncode {
    enum class Ecl(val formatBits: Int, val index: Int) { L(1, 0), M(0, 1), Q(3, 2), H(2, 3) }

    internal val ECC_CODEWORDS_PER_BLOCK = arrayOf(
        intArrayOf(-1, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30),
        intArrayOf(-1, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28),
        intArrayOf(-1, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30, 30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30),
        intArrayOf(-1, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30),
    )
    internal val NUM_EC_BLOCKS = arrayOf(
        intArrayOf(-1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25),
        intArrayOf(-1, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49),
        intArrayOf(-1, 1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34, 34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68),
        intArrayOf(-1, 1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35, 37, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81),
    )
    internal const val MIN_VERSION = 1
    internal const val MAX_VERSION = 40

    /** The module matrix for [text] (UTF-8); throws when it does not fit version 40. */
    fun encode(text: String, ecl: Ecl = Ecl.M): Array<BooleanArray> {
        val data = text.toByteArray(Charsets.UTF_8)
        val (version, codewords) = buildCodewords(data, ecl)
        val size = version * 4 + 17
        val base = Array(size) { BooleanArray(size) }
        val isFunction = Array(size) { BooleanArray(size) }
        drawFunctionPatterns(base, isFunction, version)
        drawCodewords(base, isFunction, codewords)
        var bestPenalty = Int.MAX_VALUE
        var best = base
        for (mask in 0 until 8) {
            val trial = Array(size) { base[it].copyOf() }
            applyMask(trial, isFunction, mask)
            drawFormatBits(trial, ecl, mask)
            drawVersionBits(trial, version)
            val p = penaltyScore(trial)
            if (p < bestPenalty) {
                bestPenalty = p
                best = trial
            }
        }
        return best
    }

    // ── GF(256), Reed-Solomon ──────────────────────────────────────────────

    private fun gfMultiply(x: Int, y: Int): Int {
        var z = 0
        for (i in 7 downTo 0) {
            z = (z shl 1) xor ((z ushr 7) * 0x11d)
            z = z xor (((y ushr i) and 1) * x)
        }
        return z and 0xff
    }

    private fun rsDivisor(degree: Int): IntArray {
        val result = IntArray(degree)
        result[degree - 1] = 1
        var root = 1
        for (i in 0 until degree) {
            for (j in 0 until degree) {
                result[j] = gfMultiply(result[j], root)
                if (j + 1 < degree) result[j] = result[j] xor result[j + 1]
            }
            root = gfMultiply(root, 0x02)
        }
        return result
    }

    private fun rsRemainder(data: IntArray, divisor: IntArray): IntArray {
        val result = IntArray(divisor.size)
        for (b in data) {
            val factor = b xor result[0]
            System.arraycopy(result, 1, result, 0, result.size - 1)
            result[result.size - 1] = 0
            for (i in result.indices) result[i] = result[i] xor gfMultiply(divisor[i], factor)
        }
        return result
    }

    // ── geometry ───────────────────────────────────────────────────────────

    internal fun rawDataModules(ver: Int): Int {
        var result = (16 * ver + 128) * ver + 64
        if (ver >= 2) {
            val numAlign = ver / 7 + 2
            result -= (25 * numAlign - 10) * numAlign - 55
            if (ver >= 7) result -= 36
        }
        return result
    }

    private fun dataCodewords(ver: Int, ecl: Ecl): Int =
        rawDataModules(ver) / 8 - ECC_CODEWORDS_PER_BLOCK[ecl.index][ver] * NUM_EC_BLOCKS[ecl.index][ver]

    private fun alignmentPositions(ver: Int): List<Int> {
        if (ver == 1) return emptyList()
        val numAlign = ver / 7 + 2
        val size = ver * 4 + 17
        val step = if (ver == 32) 26 else ((size - 13 + (numAlign * 2 - 2) - 1) / (numAlign * 2 - 2)) * 2
        val result = mutableListOf(6)
        var pos = size - 7
        while (result.size < numAlign) {
            result.add(1, pos)
            pos -= step
        }
        return result
    }

    private fun countBits(ver: Int): Int = if (ver <= 9) 8 else 16

    // ── codewords ──────────────────────────────────────────────────────────

    private fun buildCodewords(data: ByteArray, ecl: Ecl): Pair<Int, IntArray> {
        var version = 1
        while (true) {
            require(version <= MAX_VERSION) { "QR: content too long for version 40" }
            if (4 + countBits(version) + data.size * 8 <= dataCodewords(version, ecl) * 8) break
            version++
        }
        val bits = ArrayList<Int>()
        fun append(v: Int, len: Int) { for (i in len - 1 downTo 0) bits.add((v ushr i) and 1) }
        append(0x4, 4)
        append(data.size, countBits(version))
        for (b in data) append(b.toInt() and 0xff, 8)
        val capacity = dataCodewords(version, ecl) * 8
        append(0, minOf(4, capacity - bits.size))
        append(0, (8 - bits.size % 8) % 8)
        var pad = 0xec
        while (bits.size < capacity) {
            append(pad, 8)
            pad = pad xor 0xec xor 0x11
        }
        val words = IntArray(bits.size / 8)
        for (i in bits.indices) words[i ushr 3] = words[i ushr 3] or (bits[i] shl (7 - (i and 7)))
        return version to interleave(words, version, ecl)
    }

    private fun interleave(data: IntArray, version: Int, ecl: Ecl): IntArray {
        val numBlocks = NUM_EC_BLOCKS[ecl.index][version]
        val eccLen = ECC_CODEWORDS_PER_BLOCK[ecl.index][version]
        val raw = rawDataModules(version) / 8
        val numShort = numBlocks - raw % numBlocks
        val shortLen = raw / numBlocks
        val divisor = rsDivisor(eccLen)
        val blocks = ArrayList<IntArray>()
        var k = 0
        for (i in 0 until numBlocks) {
            val datLen = shortLen - eccLen + (if (i < numShort) 0 else 1)
            val dat = data.copyOfRange(k, k + datLen)
            k += datLen
            val ecc = rsRemainder(dat, divisor)
            val block = IntArray(shortLen + 1)
            System.arraycopy(dat, 0, block, 0, dat.size)
            System.arraycopy(ecc, 0, block, shortLen + 1 - eccLen, ecc.size)
            blocks.add(block)
        }
        val result = IntArray(raw)
        var idx = 0
        for (i in blocks[0].indices) {
            for (j in blocks.indices) {
                if (i != shortLen - eccLen || j >= numShort) result[idx++] = blocks[j][i]
            }
        }
        return result
    }

    // ── modules ────────────────────────────────────────────────────────────

    private fun finder(m: Array<BooleanArray>, f: Array<BooleanArray>, size: Int, cx: Int, cy: Int) {
        for (dy in -4..4) for (dx in -4..4) {
            val x = cx + dx
            val y = cy + dy
            if (x < 0 || x >= size || y < 0 || y >= size) continue
            val dist = maxOf(Math.abs(dx), Math.abs(dy))
            m[y][x] = dist != 2 && dist != 4
            f[y][x] = true
        }
    }

    private fun alignment(m: Array<BooleanArray>, f: Array<BooleanArray>, cx: Int, cy: Int) {
        for (dy in -2..2) for (dx in -2..2) {
            m[cy + dy][cx + dx] = maxOf(Math.abs(dx), Math.abs(dy)) != 1
            f[cy + dy][cx + dx] = true
        }
    }

    private fun drawFunctionPatterns(m: Array<BooleanArray>, f: Array<BooleanArray>, version: Int) {
        val size = m.size
        for (i in 0 until size) {
            m[6][i] = i % 2 == 0
            m[i][6] = i % 2 == 0
            f[6][i] = true
            f[i][6] = true
        }
        finder(m, f, size, 3, 3)
        finder(m, f, size, size - 4, 3)
        finder(m, f, size, 3, size - 4)
        val pos = alignmentPositions(version)
        val n = pos.size
        for (i in 0 until n) for (j in 0 until n) {
            val corner = (i == 0 && j == 0) || (i == 0 && j == n - 1) || (i == n - 1 && j == 0)
            if (!corner) alignment(m, f, pos[i], pos[j])
        }
        m[size - 8][8] = true
        f[size - 8][8] = true
        for (i in 0..8) {
            f[8][i] = true
            f[i][8] = true
        }
        for (i in 0 until 8) {
            f[8][size - 1 - i] = true
            f[size - 1 - i][8] = true
        }
        if (version >= 7) {
            for (i in 0 until 6) for (j in 0 until 3) {
                f[size - 11 + j][i] = true
                f[i][size - 11 + j] = true
            }
        }
    }

    /**
     * Which modules of a [version] code are function patterns (finders,
     * timing, alignment, format/version areas) — the web's
     * `functionModuleMap`. Built from the same [drawFunctionPatterns] the
     * encoder uses; the reader needs it to skip those modules.
     */
    internal fun functionModuleMap(version: Int): Array<BooleanArray> {
        val size = version * 4 + 17
        val isFunction = Array(size) { BooleanArray(size) }
        drawFunctionPatterns(Array(size) { BooleanArray(size) }, isFunction, version)
        return isFunction
    }

    private fun drawFormatBits(m: Array<BooleanArray>, ecl: Ecl, mask: Int) {
        val size = m.size
        val data = (ecl.formatBits shl 3) or mask
        var rem = data
        for (i in 0 until 10) rem = (rem shl 1) xor ((rem ushr 9) * 0x537)
        val bits = ((data shl 10) or rem) xor 0x5412
        fun bit(i: Int) = ((bits ushr i) and 1) == 1
        for (i in 0..5) m[i][8] = bit(i)
        m[7][8] = bit(6)
        m[8][8] = bit(7)
        m[8][7] = bit(8)
        for (i in 9 until 15) m[8][14 - i] = bit(i)
        for (i in 0 until 8) m[8][size - 1 - i] = bit(i)
        for (i in 8 until 15) m[size - 15 + i][8] = bit(i)
        m[size - 8][8] = true
    }

    private fun drawVersionBits(m: Array<BooleanArray>, version: Int) {
        if (version < 7) return
        val size = m.size
        var rem = version
        for (i in 0 until 12) rem = (rem shl 1) xor ((rem ushr 11) * 0x1f25)
        val bits = (version shl 12) or rem
        for (i in 0 until 18) {
            val bit = ((bits ushr i) and 1) == 1
            val a = size - 11 + i % 3
            val b = i / 3
            m[a][b] = bit
            m[b][a] = bit
        }
    }

    private fun drawCodewords(m: Array<BooleanArray>, f: Array<BooleanArray>, codewords: IntArray) {
        val size = m.size
        var i = 0
        var right = size - 1
        while (right >= 1) {
            if (right == 6) right = 5
            for (vert in 0 until size) {
                for (j in 0 until 2) {
                    val x = right - j
                    val upward = ((right + 1) and 2) == 0
                    val y = if (upward) size - 1 - vert else vert
                    if (!f[y][x] && i < codewords.size * 8) {
                        m[y][x] = ((codewords[i ushr 3] ushr (7 - (i and 7))) and 1) == 1
                        i++
                    }
                }
            }
            right -= 2
        }
    }

    internal fun applyMask(m: Array<BooleanArray>, f: Array<BooleanArray>, mask: Int) {
        val size = m.size
        for (y in 0 until size) for (x in 0 until size) {
            if (f[y][x]) continue
            val invert = when (mask) {
                0 -> (x + y) % 2 == 0
                1 -> y % 2 == 0
                2 -> x % 3 == 0
                3 -> (x + y) % 3 == 0
                4 -> (x / 3 + y / 2) % 2 == 0
                5 -> (x * y) % 2 + (x * y) % 3 == 0
                6 -> ((x * y) % 2 + (x * y) % 3) % 2 == 0
                7 -> ((x + y) % 2 + (x * y) % 3) % 2 == 0
                else -> false
            }
            if (invert) m[y][x] = !m[y][x]
        }
    }

    private fun penaltyScore(m: Array<BooleanArray>): Int {
        val size = m.size
        fun get(r: Int, c: Int) = if (m[r][c]) 1 else 0
        var points = 0
        for (row in 0 until size) {
            var sameCol = 0
            var sameRow = 0
            var lastCol = -1
            var lastRow = -1
            for (col in 0 until size) {
                var mod = get(row, col)
                if (mod == lastCol) sameCol++ else {
                    if (sameCol >= 5) points += 3 + (sameCol - 5)
                    lastCol = mod
                    sameCol = 1
                }
                mod = get(col, row)
                if (mod == lastRow) sameRow++ else {
                    if (sameRow >= 5) points += 3 + (sameRow - 5)
                    lastRow = mod
                    sameRow = 1
                }
            }
            if (sameCol >= 5) points += 3 + (sameCol - 5)
            if (sameRow >= 5) points += 3 + (sameRow - 5)
        }
        var n2 = 0
        for (row in 0 until size - 1) for (col in 0 until size - 1) {
            val s = get(row, col) + get(row, col + 1) + get(row + 1, col) + get(row + 1, col + 1)
            if (s == 4 || s == 0) n2++
        }
        points += n2 * 3
        var n3 = 0
        for (row in 0 until size) {
            var bc = 0
            var br = 0
            for (col in 0 until size) {
                bc = ((bc shl 1) and 0x7ff) or get(row, col)
                if (col >= 10 && (bc == 0x5d0 || bc == 0x05d)) n3++
                br = ((br shl 1) and 0x7ff) or get(col, row)
                if (col >= 10 && (br == 0x5d0 || br == 0x05d)) n3++
            }
        }
        points += n3 * 40
        var dark = 0
        for (row in 0 until size) for (col in 0 until size) dark += get(row, col)
        // JS: Math.ceil((dark*100/(size*size))/5) on a real number.
        val k = Math.abs(Math.ceil(dark * 100.0 / (size * size) / 5.0).toInt() - 10)
        points += k * 10
        return points
    }
}
