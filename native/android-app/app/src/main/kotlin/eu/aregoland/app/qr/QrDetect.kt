package eu.aregoland.app.qr

/**
 * The app's own QR reader, part 2: picture -> module matrix (ISO/IEC 18004;
 * cover 4477) — the web's `qr-detect.ts` (992b) line by line: same block size,
 * same thresholds, same order of attempts, so the phone reads what the web
 * reads. [QrDecode] turns the matrix into text. Plain arithmetic, no Android
 * class and no library: the input is a tight grayscale buffer (the camera's Y
 * plane via [fromLuma], or RGBA via [toGrayscale]).
 *
 * Steps:
 *  1. Black and white — not one fixed threshold but per 8x8 block from the
 *     local mean, so uneven light (lamp left, shadow right) survives.
 *  2. Find the three finder patterns (the 1:1:3:1:1 run in the corners): row
 *     by row, then cross-checked vertically and horizontally.
 *  3. Assign the three finders to corners (which one is top left?) and
 *     estimate module size and version size from them.
 *  4. Look for the bottom-right alignment pattern (version 2 and up) — it
 *     allows the perspective correction when the code is held at a slant.
 *  5. Lay a grid over the picture and read module by module.
 *
 * Number semantics follow the TS: everything the TS computes as a float is a
 * Double here, typed-array cells (Uint8Array, Int32Array) are Int/Byte, and
 * JS `Math.round` is Java's `Math.round` (both round half up).
 */
object QrDetect {
    /** Black-and-white picture; `bits[y * width + x] == 1` = dark (TS `BitMatrix`). */
    class BitMatrix(val width: Int, val height: Int, val bits: ByteArray) {
        fun get(x: Int, y: Int): Boolean {
            if (x < 0 || y < 0 || x >= width || y >= height) return false
            return bits[y * width + x].toInt() == 1
        }
    }

    /** A point in picture coordinates (TS `Point`). */
    class Point(val x: Double, val y: Double)

    /** A finder candidate; merged hits update it in place (TS `Finder`). */
    class Finder(var x: Double, var y: Double, var moduleSize: Double, var count: Int)

    /** The three finders assigned to their corners (TS `orderFinders` result). */
    class Corners(val topLeft: Finder, val topRight: Finder, val bottomLeft: Finder)

    // ── 1. black and white ─────────────────────────────────────────────────

    private const val BLOCK = 8
    /** A block this flat holds no pattern — its neighbours decide. */
    private const val MIN_DYNAMIC_RANGE = 24

    private fun u8(b: Byte): Int = b.toInt() and 0xFF

    /**
     * Copies a camera Y (luminance) plane with row padding [rowStride] into a
     * tight `width * height` grayscale buffer (pixel stride 1, as Android's Y
     * plane always is). Not in the TS — the web starts from RGBA instead.
     */
    fun fromLuma(y: ByteArray, width: Int, height: Int, rowStride: Int): ByteArray {
        val gray = ByteArray(width * height)
        for (row in 0 until height) System.arraycopy(y, row * rowStride, gray, row * width, width)
        return gray
    }

    /** RGBA -> grayscale with the standard weights in integers — TS `toGrayscale`. */
    fun toGrayscale(rgba: ByteArray, width: Int, height: Int): ByteArray {
        val gray = ByteArray(width * height)
        var p = 0
        for (i in gray.indices) {
            gray[i] = ((u8(rgba[p]) * 306 + u8(rgba[p + 1]) * 601 + u8(rgba[p + 2]) * 117) shr 10).toByte()
            p += 4
        }
        return gray
    }

    /**
     * Local thresholding — TS `binarize`: per 8x8 block the mean, then
     * smoothed over the 3x3 block neighbourhood. A block without contrast
     * takes a threshold below its minimum so white paper does not turn into
     * noise. `averages` is an Int32Array in the TS: stores truncate.
     */
    fun binarize(gray: ByteArray, width: Int, height: Int): BitMatrix {
        val bw = maxOf(1, (width + BLOCK - 1) / BLOCK)
        val bh = maxOf(1, (height + BLOCK - 1) / BLOCK)
        val averages = IntArray(bw * bh)

        for (by in 0 until bh) {
            for (bx in 0 until bw) {
                val x0 = bx * BLOCK
                val y0 = by * BLOCK
                val x1 = minOf(x0 + BLOCK, width)
                val y1 = minOf(y0 + BLOCK, height)
                var sum = 0
                var min = 255
                var max = 0
                var n = 0
                for (y in y0 until y1) {
                    for (x in x0 until x1) {
                        val v = u8(gray[y * width + x])
                        sum += v
                        if (v < min) min = v
                        if (v > max) max = v
                        n++
                    }
                }
                var avg: Double = if (n > 0) sum.toDouble() / n else 128.0
                if (max - min <= MIN_DYNAMIC_RANGE) {
                    // Flat: assume light. The left/upper neighbour knows more.
                    avg = min / 2.0
                    if (by > 0 && bx > 0) {
                        val neighbour =
                            (averages[(by - 1) * bw + bx] + 2 * averages[by * bw + bx - 1] + averages[(by - 1) * bw + bx - 1]) / 4.0
                        if (min < neighbour) avg = neighbour
                    }
                }
                averages[by * bw + bx] = avg.toInt()
            }
        }

        val bits = ByteArray(width * height)
        for (by in 0 until bh) {
            for (bx in 0 until bw) {
                // Smooth over the 3x3 neighbourhood — no hard block edges.
                val left = maxOf(0, minOf(bx, bw - 3))
                val top = maxOf(0, minOf(by, bh - 3))
                var sum = 0
                var n = 0
                var dy = 0
                while (dy < 3 && top + dy < bh) {
                    var dx = 0
                    while (dx < 3 && left + dx < bw) {
                        sum += averages[(top + dy) * bw + left + dx]
                        n++
                        dx++
                    }
                    dy++
                }
                val threshold = sum.toDouble() / maxOf(1, n)
                val x0 = bx * BLOCK
                val y0 = by * BLOCK
                val x1 = minOf(x0 + BLOCK, width)
                val y1 = minOf(y0 + BLOCK, height)
                for (y in y0 until y1) {
                    for (x in x0 until x1) {
                        if (u8(gray[y * width + x]) <= threshold) bits[y * width + x] = 1
                    }
                }
            }
        }
        return BitMatrix(width, height, bits)
    }

    // ── 2. finder patterns ─────────────────────────────────────────────────

    /** Do five run lengths fit 1:1:3:1:1? Returns the module size — TS `matchFinderRatio`. */
    private fun matchFinderRatio(runs: IntArray): Double? {
        val total = runs[0] + runs[1] + runs[2] + runs[3] + runs[4]
        if (total < 7) return null
        val moduleSize = total / 7.0
        val tolerance = moduleSize / 2
        val want = FINDER_WANT
        for (i in 0 until 5) {
            if (Math.abs(runs[i] - want[i] * moduleSize) >= want[i] * tolerance) return null
        }
        return moduleSize
    }

    private val FINDER_WANT = intArrayOf(1, 1, 3, 1, 1)

    /**
     * Finds finder candidates — TS `findFinderPatterns`. Rows (with a skip)
     * searched for 1:1:3:1:1, each hit cross-checked vertically and then
     * horizontally again. Equal spots are merged and counted — real finders
     * hit several times.
     */
    fun findFinderPatterns(img: BitMatrix): MutableList<Finder> {
        val found = ArrayList<Finder>()
        // Row skip: a finder is at least 7 modules high, every n-th row still hits it.
        val skip = maxOf(1, img.height / 240)

        var y = skip
        while (y < img.height) {
            // Split the row into runs (colour changes with every entry).
            val runs = ArrayList<Int>()
            val starts = ArrayList<Int>()
            var colour = img.get(0, y)
            val firstColour = colour
            var run = 0
            var start = 0
            for (x in 0 until img.width) {
                val c = img.get(x, y)
                if (c == colour) {
                    run++
                } else {
                    runs.add(run)
                    starts.add(start)
                    colour = c
                    start = x
                    run = 1
                }
            }
            runs.add(run)
            starts.add(start)

            // Five consecutive runs, starting with DARK.
            var i = if (firstColour) 0 else 1
            while (i + 4 < runs.size) {
                val window = intArrayOf(runs[i], runs[i + 1], runs[i + 2], runs[i + 3], runs[i + 4])
                val moduleSize = matchFinderRatio(window)
                if (moduleSize != null) {
                    val centerX = starts[i + 2] + window[2] / 2.0
                    // Cap for the cross-checks: twice the middle dark run; only
                    // stops running away over a long dark area.
                    val maxCount = window[2] * 2
                    val centerY = crossCheckVertical(img, Math.round(centerX).toInt(), y, maxCount)
                    val refinedX = if (centerY == null) null
                    else crossCheckHorizontal(img, Math.round(centerY).toInt(), Math.round(centerX).toInt(), maxCount)
                    if (centerY != null && refinedX != null) {
                        // Count towards a known finder or add a new one.
                        val existing = found.firstOrNull { f ->
                            Math.abs(f.x - refinedX) < f.moduleSize &&
                                Math.abs(f.y - centerY) < f.moduleSize &&
                                Math.abs(f.moduleSize - moduleSize) <= maxOf(1.0, f.moduleSize / 2)
                        }
                        if (existing != null) {
                            val n = existing.count + 1
                            existing.x = (existing.x * existing.count + refinedX) / n
                            existing.y = (existing.y * existing.count + centerY) / n
                            existing.moduleSize = (existing.moduleSize * existing.count + moduleSize) / n
                            existing.count = n
                        } else {
                            found.add(Finder(refinedX, centerY, moduleSize, 1))
                        }
                    }
                }
                i += 2
            }
            y += skip
        }
        return found
    }

    /** Vertical cross-check — the refined Y centre; TS `crossCheckVertical`. */
    private fun crossCheckVertical(img: BitMatrix, x: Int, startY: Int, maxCount: Int): Double? {
        val runs = IntArray(5)
        var y = startY
        while (y >= 0 && img.get(x, y) && runs[2] <= maxCount) { runs[2]++; y-- }
        if (y < 0 || runs[2] > maxCount) return null
        while (y >= 0 && !img.get(x, y) && runs[1] <= maxCount) { runs[1]++; y-- }
        if (y < 0 || runs[1] > maxCount) return null
        while (y >= 0 && img.get(x, y) && runs[0] <= maxCount) { runs[0]++; y-- }
        if (runs[0] > maxCount) return null

        y = startY + 1
        while (y < img.height && img.get(x, y) && runs[2] <= maxCount) { runs[2]++; y++ }
        if (y >= img.height || runs[2] > maxCount) return null
        while (y < img.height && !img.get(x, y) && runs[3] <= maxCount) { runs[3]++; y++ }
        if (y >= img.height || runs[3] > maxCount) return null
        while (y < img.height && img.get(x, y) && runs[4] <= maxCount) { runs[4]++; y++ }
        if (runs[4] > maxCount) return null

        if (matchFinderRatio(runs) == null) return null
        // y now sits past the last dark run: count back to the centre.
        return y - runs[4] - runs[3] - runs[2] / 2.0
    }

    /** Horizontal cross-check — the refined X centre; TS `crossCheckHorizontal`. */
    private fun crossCheckHorizontal(img: BitMatrix, y: Int, startX: Int, maxCount: Int): Double? {
        val runs = IntArray(5)
        var x = startX
        while (x >= 0 && img.get(x, y) && runs[2] <= maxCount) { runs[2]++; x-- }
        if (x < 0 || runs[2] > maxCount) return null
        while (x >= 0 && !img.get(x, y) && runs[1] <= maxCount) { runs[1]++; x-- }
        if (x < 0 || runs[1] > maxCount) return null
        while (x >= 0 && img.get(x, y) && runs[0] <= maxCount) { runs[0]++; x-- }
        if (runs[0] > maxCount) return null

        x = startX + 1
        while (x < img.width && img.get(x, y) && runs[2] <= maxCount) { runs[2]++; x++ }
        if (x >= img.width || runs[2] > maxCount) return null
        while (x < img.width && !img.get(x, y) && runs[3] <= maxCount) { runs[3]++; x++ }
        if (x >= img.width || runs[3] > maxCount) return null
        while (x < img.width && img.get(x, y) && runs[4] <= maxCount) { runs[4]++; x++ }
        if (runs[4] > maxCount) return null

        if (matchFinderRatio(runs) == null) return null
        return x - runs[4] - runs[3] - runs[2] / 2.0
    }

    // ── 3. corners ─────────────────────────────────────────────────────────

    private fun dist(ax: Double, ay: Double, bx: Double, by: Double): Double = Math.hypot(ax - bx, ay - by)
    private fun dist(a: Finder, b: Finder): Double = dist(a.x, a.y, b.x, b.y)

    /**
     * Picks the trio that best forms a right isosceles triangle (how the three
     * finders stand to each other) and assigns corners — TS `orderFinders`.
     */
    fun orderFinders(candidates: List<Finder>): Corners? {
        val strong = candidates.filter { it.count >= 2 }
        // Stable sort, like JS Array.prototype.sort.
        val pool = (if (strong.size >= 3) strong else candidates).sortedByDescending { it.count }.take(8)
        if (pool.size < 3) return null

        var bestScore = 0.0
        var bestTrio: Array<Finder>? = null
        for (i in pool.indices) {
            for (j in i + 1 until pool.size) {
                for (k in j + 1 until pool.size) {
                    val trio = arrayOf(pool[i], pool[j], pool[k])
                    // Module sizes must agree — otherwise they do not belong together.
                    val avgSize = (trio[0].moduleSize + trio[1].moduleSize + trio[2].moduleSize) / 3
                    val sizeSpread = maxOf(
                        Math.abs(trio[0].moduleSize - avgSize),
                        Math.abs(trio[1].moduleSize - avgSize),
                        Math.abs(trio[2].moduleSize - avgSize),
                    ) / avgSize
                    if (sizeSpread > 0.5) continue

                    // The longest side is the hypotenuse; the corner opposite it is top left.
                    val d01 = dist(trio[0], trio[1])
                    val d02 = dist(trio[0], trio[2])
                    val d12 = dist(trio[1], trio[2])
                    val longest = maxOf(d01, d02, d12)
                    val legA: Double
                    val legB: Double
                    if (longest == d01) { legA = d02; legB = d12 }
                    else if (longest == d02) { legA = d01; legB = d12 }
                    else { legA = d01; legB = d02 }
                    if (legA < 1 || legB < 1) continue

                    // Isosceles (both legs equal) and right-angled (Pythagoras).
                    val legRatio = Math.abs(legA - legB) / maxOf(legA, legB)
                    val rightAngle = Math.abs(legA * legA + legB * legB - longest * longest) / (longest * longest)
                    val score = legRatio + rightAngle + sizeSpread
                    if (legRatio > 0.35 || rightAngle > 0.35) continue
                    if (bestTrio == null || score < bestScore) {
                        bestScore = score
                        bestTrio = trio
                    }
                }
            }
        }
        val trio = bestTrio ?: return null

        val a = trio[0]
        val b = trio[1]
        val c = trio[2]
        val dAB = dist(a, b)
        val dAC = dist(a, c)
        val dBC = dist(b, c)
        val topLeft: Finder
        val p1: Finder
        val p2: Finder
        if (dBC >= dAB && dBC >= dAC) { topLeft = a; p1 = b; p2 = c }
        else if (dAC >= dAB && dAC >= dBC) { topLeft = b; p1 = a; p2 = c }
        else { topLeft = c; p1 = a; p2 = b }

        // The cross product decides which of the two is top right. Picture y
        // grows DOWN: topLeft->p1 to the right and topLeft->p2 down gives a
        // POSITIVE cross product — then p1 is top right.
        val cross = (p1.x - topLeft.x) * (p2.y - topLeft.y) - (p1.y - topLeft.y) * (p2.x - topLeft.x)
        return if (cross > 0) Corners(topLeft, p1, p2) else Corners(topLeft, p2, p1)
    }

    // ── 3b. module size along the connecting line ──────────────────────────

    /**
     * Length of the dark->light->dark run from (fromX, fromY) towards
     * (toX, toY) on a Bresenham line, so it measures equally well in every
     * direction (a row cuts a 45-degree code diagonally and measures modules
     * sqrt(2) too wide). NaN when the run is not fully in the picture —
     * TS `blackWhiteBlackRun`.
     */
    private fun blackWhiteBlackRun(img: BitMatrix, fromX: Int, fromY: Int, toX: Int, toY: Int): Double {
        val steep = Math.abs(toY - fromY) > Math.abs(toX - fromX)
        var fx = fromX
        var fy = fromY
        var tx = toX
        var ty = toY
        if (steep) { fx = fromY; fy = fromX; tx = toY; ty = toX }

        val dx = Math.abs(tx - fx)
        val dy = Math.abs(ty - fy)
        var error = -dx / 2.0
        val xstep = if (fx < tx) 1 else -1
        val ystep = if (fy < ty) 1 else -1

        var state = 0 // 0 = in the first dark, 1 = in the light, 2 = in the second dark
        val xLimit = tx + xstep
        var y = fy
        var x = fx
        while (x != xLimit) {
            val realX = if (steep) y else x
            val realY = if (steep) x else y
            if ((state == 1) == img.get(realX, realY)) {
                if (state == 2) return Math.hypot((x - fx).toDouble(), (y - fy).toDouble())
                state++
            }
            error += dy
            if (error > 0) {
                if (y == ty) break
                y += ystep
                error -= dx
            }
            x += xstep
        }
        if (state == 2) return Math.hypot((tx + xstep - fx).toDouble(), (ty - fy).toDouble())
        return Double.NaN
    }

    /** The same run both ways — the full finder width; TS `blackWhiteBlackRunBothWays`. */
    private fun blackWhiteBlackRunBothWays(img: BitMatrix, fromX: Int, fromY: Int, toX: Int, toY: Int): Double {
        val forward = blackWhiteBlackRun(img, fromX, fromY, toX, toY)

        // Opposite direction, clipped at the picture edge.
        var scale = 1.0
        var otherToX = fromX - (toX - fromX)
        if (otherToX < 0) { scale = fromX.toDouble() / (fromX - otherToX); otherToX = 0 }
        else if (otherToX >= img.width) { scale = (img.width - 1 - fromX).toDouble() / (otherToX - fromX); otherToX = img.width - 1 }
        var otherToY = Math.round(fromY - (toY - fromY) * scale).toInt()
        scale = 1.0
        if (otherToY < 0) { scale = fromY.toDouble() / (fromY - otherToY); otherToY = 0 }
        else if (otherToY >= img.height) { scale = (img.height - 1 - fromY).toDouble() / (otherToY - fromY); otherToY = img.height - 1 }
        otherToX = Math.round(fromX + (otherToX - fromX) * scale).toInt()

        val backward = blackWhiteBlackRun(img, fromX, fromY, otherToX, otherToY)
        // The middle pixel counts in both runs — subtract it once.
        return forward + backward - 1
    }

    /** Module size between two finders, measured at both ends — TS `moduleSizeBetween`. */
    private fun moduleSizeBetween(img: BitMatrix, a: Finder, b: Finder): Double {
        val ax = Math.round(a.x).toInt()
        val ay = Math.round(a.y).toInt()
        val bx = Math.round(b.x).toInt()
        val by = Math.round(b.y).toInt()
        val one = blackWhiteBlackRunBothWays(img, ax, ay, bx, by)
        val two = blackWhiteBlackRunBothWays(img, bx, by, ax, ay)
        if (one.isNaN()) return two / 7
        if (two.isNaN()) return one / 7
        return (one + two) / 14
    }

    // ── 4. alignment pattern ───────────────────────────────────────────────

    /** Are three runs each about one module wide (1:1:1)? — TS `matchAlignmentRatio`. */
    private fun matchAlignmentRatio(runs: IntArray, moduleSize: Double): Boolean {
        val tolerance = moduleSize / 2
        for (i in 0 until 3) {
            if (Math.abs(runs[i] - moduleSize) >= tolerance) return false
        }
        return true
    }

    /** The 5x5 alignment pattern: dark rim, light ring, dark centre. */
    private val ALIGNMENT_SHAPE = arrayOf(
        intArrayOf(1, 1, 1, 1, 1),
        intArrayOf(1, 0, 0, 0, 1),
        intArrayOf(1, 0, 1, 0, 1),
        intArrayOf(1, 0, 0, 0, 1),
        intArrayOf(1, 1, 1, 1, 1),
    )

    /**
     * Is there really an alignment pattern at (cx, cy)? Samples all 25
     * modules against the shape; two outliers allowed — TS `looksLikeAlignment`.
     */
    private fun looksLikeAlignment(img: BitMatrix, cx: Double, cy: Double, moduleSize: Double): Boolean {
        var wrong = 0
        for (dy in -2..2) {
            for (dx in -2..2) {
                val x = Math.round(cx + dx * moduleSize).toInt()
                val y = Math.round(cy + dy * moduleSize).toInt()
                if (x < 0 || y < 0 || x >= img.width || y >= img.height) return false
                val want = ALIGNMENT_SHAPE[dy + 2][dx + 2] == 1
                if (img.get(x, y) != want) wrong++
            }
        }
        return wrong <= 2
    }

    /**
     * Searches a window around (estX, estY) for the 5x5 alignment pattern —
     * TS `findAlignment`. Looks for light/dark/light one module each, checks
     * it vertically and then the full shape. null = not found here; the caller
     * goes on without perspective correction.
     */
    private fun findAlignment(img: BitMatrix, estX: Double, estY: Double, moduleSize: Double, radius: Double): Point? {
        val left = maxOf(0, Math.floor(estX - radius).toInt())
        val right = minOf(img.width - 1, Math.ceil(estX + radius).toInt())
        val top = maxOf(0, Math.floor(estY - radius).toInt())
        val bottom = minOf(img.height - 1, Math.ceil(estY + radius).toInt())
        if (right - left < moduleSize * 5 || bottom - top < moduleSize * 5) return null

        var bestPoint: Point? = null
        var bestDist = Double.POSITIVE_INFINITY

        for (y in top..bottom) {
            // Split the row section into runs.
            val runs = ArrayList<Int>()
            val starts = ArrayList<Int>()
            var colour = img.get(left, y)
            val firstColour = colour
            var run = 0
            var start = left
            for (x in left..right) {
                val c = img.get(x, y)
                if (c == colour) run++
                else {
                    runs.add(run)
                    starts.add(start)
                    colour = c
                    start = x
                    run = 1
                }
            }
            runs.add(run)
            starts.add(start)

            // The INNER part of the pattern: light, dark (centre), light.
            var i = if (firstColour) 1 else 0
            while (i + 2 < runs.size) {
                val window = intArrayOf(runs[i], runs[i + 1], runs[i + 2])
                if (matchAlignmentRatio(window, moduleSize)) {
                    val cx = starts[i + 1] + window[1] / 2.0
                    val cy = crossCheckAlignmentVertical(img, Math.round(cx).toInt(), y, moduleSize)
                    if (cy != null) {
                        // The LOCAL module width for the shape check (a slanted
                        // code has narrower modules bottom right).
                        val localModule = (window[0] + window[1] + window[2]) / 3.0
                        if (looksLikeAlignment(img, cx, cy, localModule)) {
                            val d = Math.hypot(cx - estX, cy - estY)
                            if (d < bestDist) {
                                bestDist = d
                                bestPoint = Point(cx, cy)
                            }
                        }
                    }
                }
                i += 2
            }
        }
        return bestPoint
    }

    /**
     * Vertical cross-check of the alignment pattern — light, dark (centre),
     * light; startY lies in the dark centre. The refined Y centre — TS
     * `crossCheckAlignmentVertical`.
     */
    private fun crossCheckAlignmentVertical(img: BitMatrix, x: Int, startY: Int, moduleSize: Double): Double? {
        val maxCount = Math.ceil(moduleSize * 2)
        val runs = IntArray(3) // [0] = light above, [1] = dark centre, [2] = light below
        var y = startY
        while (y >= 0 && img.get(x, y) && runs[1] <= maxCount) { runs[1]++; y-- }
        if (y < 0 || runs[1] > maxCount) return null
        while (y >= 0 && !img.get(x, y) && runs[0] <= maxCount) { runs[0]++; y-- }
        if (runs[0] > maxCount) return null

        y = startY + 1
        while (y < img.height && img.get(x, y) && runs[1] <= maxCount) { runs[1]++; y++ }
        if (y >= img.height || runs[1] > maxCount) return null
        val darkEnd = y
        while (y < img.height && !img.get(x, y) && runs[2] <= maxCount) { runs[2]++; y++ }
        if (runs[2] > maxCount) return null

        if (!matchAlignmentRatio(runs, moduleSize)) return null
        return darkEnd - runs[1] / 2.0
    }

    // ── 5. perspective and sampling ────────────────────────────────────────

    /** 3x3 projective transform (TS `Transform`). */
    private class Transform(
        val a11: Double, val a12: Double, val a13: Double,
        val a21: Double, val a22: Double, val a23: Double,
        val a31: Double, val a32: Double, val a33: Double,
    )

    /** Unit square -> any quadrilateral — TS `squareToQuad`. */
    private fun squareToQuad(
        x0: Double, y0: Double, x1: Double, y1: Double, x2: Double, y2: Double, x3: Double, y3: Double,
    ): Transform {
        val dx3 = x0 - x1 + x2 - x3
        val dy3 = y0 - y1 + y2 - y3
        if (dx3 == 0.0 && dy3 == 0.0) {
            // Parallelogram — no perspective, plain affine map.
            return Transform(
                a11 = x1 - x0, a21 = x2 - x1, a31 = x0,
                a12 = y1 - y0, a22 = y2 - y1, a32 = y0,
                a13 = 0.0, a23 = 0.0, a33 = 1.0,
            )
        }
        val dx1 = x1 - x2
        val dx2 = x3 - x2
        val dy1 = y1 - y2
        val dy2 = y3 - y2
        val denominator = dx1 * dy2 - dx2 * dy1
        val a13 = (dx3 * dy2 - dx2 * dy3) / denominator
        val a23 = (dx1 * dy3 - dx3 * dy1) / denominator
        return Transform(
            a11 = x1 - x0 + a13 * x1, a21 = x3 - x0 + a23 * x3, a31 = x0,
            a12 = y1 - y0 + a13 * y1, a22 = y3 - y0 + a23 * y3, a32 = y0,
            a13 = a13, a23 = a23, a33 = 1.0,
        )
    }

    /** Adjugate = inverse up to a factor (cancels on division) — TS `adjoint`. */
    private fun adjoint(t: Transform): Transform = Transform(
        a11 = t.a22 * t.a33 - t.a23 * t.a32,
        a21 = t.a23 * t.a31 - t.a21 * t.a33,
        a31 = t.a21 * t.a32 - t.a22 * t.a31,
        a12 = t.a13 * t.a32 - t.a12 * t.a33,
        a22 = t.a11 * t.a33 - t.a13 * t.a31,
        a32 = t.a12 * t.a31 - t.a11 * t.a32,
        a13 = t.a12 * t.a23 - t.a13 * t.a22,
        a23 = t.a13 * t.a21 - t.a11 * t.a23,
        a33 = t.a11 * t.a22 - t.a12 * t.a21,
    )

    /** TS `multiply`. */
    private fun multiply(a: Transform, b: Transform): Transform = Transform(
        a11 = a.a11 * b.a11 + a.a21 * b.a12 + a.a31 * b.a13,
        a21 = a.a11 * b.a21 + a.a21 * b.a22 + a.a31 * b.a23,
        a31 = a.a11 * b.a31 + a.a21 * b.a32 + a.a31 * b.a33,
        a12 = a.a12 * b.a11 + a.a22 * b.a12 + a.a32 * b.a13,
        a22 = a.a12 * b.a21 + a.a22 * b.a22 + a.a32 * b.a23,
        a32 = a.a12 * b.a31 + a.a22 * b.a32 + a.a32 * b.a33,
        a13 = a.a13 * b.a11 + a.a23 * b.a12 + a.a33 * b.a13,
        a23 = a.a13 * b.a21 + a.a23 * b.a22 + a.a33 * b.a23,
        a33 = a.a13 * b.a31 + a.a23 * b.a32 + a.a33 * b.a33,
    )

    /** TS `quadToQuad`. */
    private fun quadToQuad(src: DoubleArray, dst: DoubleArray): Transform {
        val s = squareToQuad(src[0], src[1], src[2], src[3], src[4], src[5], src[6], src[7])
        val d = squareToQuad(dst[0], dst[1], dst[2], dst[3], dst[4], dst[5], dst[6], dst[7])
        return multiply(d, adjoint(s))
    }

    /** Map a point through the transform — TS `apply`. */
    private fun applyTransform(t: Transform, x: Double, y: Double): Point {
        val denominator = t.a13 * x + t.a23 * y + t.a33
        return Point(
            (t.a11 * x + t.a21 * y + t.a31) / denominator,
            (t.a12 * x + t.a22 * y + t.a32) / denominator,
        )
    }

    /** How far the fourth corner is moved at most (in modules). */
    private const val CORNER_SEARCH_RADIUS = 1.5
    /** Step of that search (in modules). */
    private const val CORNER_SEARCH_STEP = 0.5
    /** Only for small codes — larger ones have an alignment pattern. */
    private const val CORNER_SEARCH_MAX_DIMENSION = 45

    /**
     * Finds a QR code in a black-and-white picture and yields SEVERAL readings
     * of its module grid, best first — TS generator `detectQrMatrices`, here a
     * lazy [Sequence] (readings are built only when pulled).
     *
     * Several because three things are estimates: the alignment pattern (a
     * false hit bends the correction, so the reading without it follows), the
     * version size (neighbour sizes are tried too) and, for small codes, the
     * fourth corner (searched in small steps — the search space is the
     * perspective). Safe because the decoder checks format info and error
     * correction strictly; a wrong reading only costs time.
     *
     * Nothing yielded = nothing to find in this picture.
     */
    fun detectMatrices(img: BitMatrix): Sequence<Array<BooleanArray>> = sequence {
        val ordered = orderFinders(findFinderPatterns(img)) ?: return@sequence
        val topLeft = ordered.topLeft
        val topRight = ordered.topRight
        val bottomLeft = ordered.bottomLeft

        // Module size preferably along the connecting lines (rotation-proof);
        // otherwise the mean from finder detection.
        val fromFinders = (topLeft.moduleSize + topRight.moduleSize + bottomLeft.moduleSize) / 3
        val alongTop = moduleSizeBetween(img, topLeft, topRight)
        val alongLeft = moduleSizeBetween(img, topLeft, bottomLeft)
        val measured = listOf(alongTop, alongLeft).filter { it.isFinite() && it >= 1 }
        val moduleSize = if (measured.isNotEmpty()) measured.fold(0.0) { a, b -> a + b } / measured.size else fromFinders
        if (!(moduleSize >= 1)) return@sequence

        // Version size from both edges; the nearest and its two neighbours are tried.
        val estimated = (dist(topLeft, topRight) / moduleSize + dist(topLeft, bottomLeft) / moduleSize) / 2 + 7
        val nearest = Math.round((estimated - 17) / 4).toInt() * 4 + 17
        val dimensions = listOf(nearest, nearest - 4, nearest + 4).filter {
            it >= 21 && it <= 177 && Math.abs(it - estimated) <= 6
        }
        if (dimensions.isEmpty()) return@sequence

        // Fourth corner without alignment pattern: the parallelogram corner.
        val estBottomRightX = topRight.x - topLeft.x + bottomLeft.x
        val estBottomRightY = topRight.y - topLeft.y + bottomLeft.y

        /** One reading: lay the grid over the picture and read module by module. */
        fun sample(dimension: Int, bottomRight: Point, srcBottomRight: Double): Array<BooleanArray>? {
            val transform = quadToQuad(
                doubleArrayOf(3.5, 3.5, dimension - 3.5, 3.5, srcBottomRight, srcBottomRight, 3.5, dimension - 3.5),
                doubleArrayOf(topLeft.x, topLeft.y, topRight.x, topRight.y, bottomRight.x, bottomRight.y, bottomLeft.x, bottomLeft.y),
            )
            val matrix = Array(dimension) { BooleanArray(dimension) }
            for (y in 0 until dimension) {
                val row = matrix[y]
                for (x in 0 until dimension) {
                    val p = applyTransform(transform, x + 0.5, y + 0.5)
                    // A point outside the picture = no usable reading.
                    if (!(p.x >= 0 && p.y >= 0 && p.x < img.width && p.y < img.height)) return null
                    row[x] = img.get(Math.round(p.x).toInt(), Math.round(p.y).toInt())
                }
            }
            return matrix
        }

        // Round 1 — the obvious readings, for each size estimate.
        for (dimension in dimensions) {
            val version = (dimension - 17) / 4

            if (version >= 2) {
                // The alignment pattern sits 3 modules further in than the fourth corner.
                val pull = 1 - 3.0 / (dimension - 7)
                val estX = topLeft.x + pull * (estBottomRightX - topLeft.x)
                val estY = topLeft.y + pull * (estBottomRightY - topLeft.y)
                var hit: Point? = null
                for (factor in intArrayOf(4, 8)) {
                    hit = findAlignment(img, estX, estY, moduleSize, moduleSize * factor)
                    if (hit != null) break
                }
                if (hit != null) {
                    val withAlignment = sample(dimension, hit, dimension - 6.5)
                    if (withAlignment != null) yield(withAlignment)
                }
            }

            val withoutAlignment = sample(dimension, Point(estBottomRightX, estBottomRightY), dimension - 3.5)
            if (withoutAlignment != null) yield(withoutAlignment)
        }

        // Round 2 — search the fourth corner (perspective on small codes). Runs
        // only when the caller keeps pulling; the centre (0/0) was round 1.
        for (dimension in dimensions) {
            if (dimension > CORNER_SEARCH_MAX_DIMENSION) continue
            var dy = -CORNER_SEARCH_RADIUS
            while (dy <= CORNER_SEARCH_RADIUS) {
                var dx = -CORNER_SEARCH_RADIUS
                while (dx <= CORNER_SEARCH_RADIUS) {
                    if (!(dx == 0.0 && dy == 0.0)) {
                        val shifted = sample(
                            dimension,
                            Point(estBottomRightX + dx * moduleSize, estBottomRightY + dy * moduleSize),
                            dimension - 3.5,
                        )
                        if (shifted != null) yield(shifted)
                    }
                    dx += CORNER_SEARCH_STEP
                }
                dy += CORNER_SEARCH_STEP
            }
        }
    }
}
