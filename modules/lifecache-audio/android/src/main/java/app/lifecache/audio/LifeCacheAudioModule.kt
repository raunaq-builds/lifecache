package app.lifecache.audio

import android.media.AudioFormat
import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaFormat
import android.net.Uri
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.io.RandomAccessFile
import java.nio.ByteOrder
import java.security.MessageDigest

/** Decode an app-private recording into a temporary 16-bit PCM WAV on device. */
class LifeCacheAudioModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("LifeCacheAudio")
    AsyncFunction("decodeWavAsync") { inputUri: String -> decode(inputUri) }
    AsyncFunction("sha256Async") { inputUri: String ->
      val context = appContext.reactContext ?: throw Exceptions.ReactContextLost()
      val uri = Uri.parse(inputUri)
      require(uri.scheme == "file") { "A private file is required" }
      val file = File(requireNotNull(uri.path)).canonicalFile
      val root = context.filesDir.parentFile!!.canonicalFile
      require(file.path.startsWith(root.path + File.separator) && file.isFile) { "File is unavailable" }
      val digest = MessageDigest.getInstance("SHA-256")
      file.inputStream().buffered().use { stream ->
        val buffer = ByteArray(64 * 1024)
        while (true) {
          val n = stream.read(buffer)
          if (n < 0) break
          digest.update(buffer, 0, n)
        }
      }
      digest.digest().joinToString("") { "%02x".format(it.toInt() and 0xff) }
    }
  }

  private fun decode(inputUri: String): String {
    val context = appContext.reactContext ?: throw Exceptions.ReactContextLost()
    val uri = Uri.parse(inputUri)
    require(uri.scheme == "file") { "A private audio file is required" }
    val input = File(requireNotNull(uri.path)).canonicalFile
    val privateRoot = context.filesDir.parentFile!!.canonicalFile
    require(input.path.startsWith(privateRoot.path + File.separator) && input.isFile) { "Audio file is unavailable" }
    val output = File.createTempFile("voice-decode-", ".wav", context.cacheDir)
    val extractor = MediaExtractor()
    var codec: MediaCodec? = null
    var success = false
    try {
      extractor.setDataSource(input.path)
      val track = (0 until extractor.trackCount).firstOrNull {
        extractor.getTrackFormat(it).getString(MediaFormat.KEY_MIME)?.startsWith("audio/") == true
      } ?: throw IllegalArgumentException("No audio track")
      extractor.selectTrack(track)
      val format = extractor.getTrackFormat(track)
      if (format.containsKey(MediaFormat.KEY_DURATION)) {
        require(format.getLong(MediaFormat.KEY_DURATION) <= MAX_DURATION_US) { "Voice note exceeds five minutes" }
      }
      val mime = requireNotNull(format.getString(MediaFormat.KEY_MIME))
      codec = MediaCodec.createDecoderByType(mime)
      codec.configure(format, null, null, 0)
      codec.start()
      var inputDone = false
      var outputDone = false
      var sampleRate = 0
      var channels = 0
      var bytes = 0L
      var lastProgress = System.nanoTime()
      val info = MediaCodec.BufferInfo()
      RandomAccessFile(output, "rw").use { wav ->
        wav.write(ByteArray(44))
        while (!outputDone) {
          var progressed = false
          if (!inputDone) {
            val index = codec.dequeueInputBuffer(10_000)
            if (index >= 0) {
              val buffer = requireNotNull(codec.getInputBuffer(index))
              val size = extractor.readSampleData(buffer, 0)
              if (size < 0) {
                codec.queueInputBuffer(index, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
                inputDone = true
              } else {
                require(extractor.sampleTime <= MAX_DURATION_US) { "Voice note exceeds five minutes" }
                codec.queueInputBuffer(index, 0, size, extractor.sampleTime, 0)
                extractor.advance()
              }
              progressed = true
            }
          }
          val index = codec.dequeueOutputBuffer(info, 10_000)
          if (index == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
            val decoded = codec.outputFormat
            val rate = decoded.getInteger(MediaFormat.KEY_SAMPLE_RATE)
            val count = decoded.getInteger(MediaFormat.KEY_CHANNEL_COUNT)
            val encoding = if (decoded.containsKey(MediaFormat.KEY_PCM_ENCODING)) decoded.getInteger(MediaFormat.KEY_PCM_ENCODING) else AudioFormat.ENCODING_PCM_16BIT
            require(encoding == AudioFormat.ENCODING_PCM_16BIT && rate in 8000..192000 && count in 1..2) { "Unsupported decoded audio format" }
            require(bytes == 0L || (rate == sampleRate && count == channels)) { "Audio format changed mid-recording" }
            sampleRate = rate
            channels = count
            progressed = true
          } else if (index >= 0) {
            if (info.size > 0) {
              require(sampleRate > 0 && channels > 0) { "Audio format unavailable" }
              require(bytes + info.size <= MAX_PCM_BYTES) { "Voice note is too large" }
              val buffer = requireNotNull(codec.getOutputBuffer(index))
              buffer.position(info.offset)
              buffer.limit(info.offset + info.size)
              val chunk = ByteArray(info.size)
              buffer.get(chunk)
              wav.write(chunk)
              bytes += info.size
            }
            outputDone = (info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0
            codec.releaseOutputBuffer(index, false)
            progressed = true
          }
          if (progressed) lastProgress = System.nanoTime()
          check(System.nanoTime() - lastProgress < 30_000_000_000L) { "Audio decoding timed out" }
        }
        require(bytes > 0 && bytes % (channels * 2) == 0L) { "No complete audio samples" }
        wav.seek(0)
        val header = java.nio.ByteBuffer.allocate(44).order(ByteOrder.LITTLE_ENDIAN)
        header.put("RIFF".toByteArray(Charsets.US_ASCII)).putInt((36 + bytes).toInt())
        header.put("WAVEfmt ".toByteArray(Charsets.US_ASCII)).putInt(16).putShort(1)
        header.putShort(channels.toShort()).putInt(sampleRate).putInt(sampleRate * channels * 2)
        header.putShort((channels * 2).toShort()).putShort(16)
        header.put("data".toByteArray(Charsets.US_ASCII)).putInt(bytes.toInt())
        wav.write(header.array())
      }
      success = true
      return Uri.fromFile(output).toString()
    } finally {
      try { codec?.stop() } catch (_: Exception) { }
      codec?.release()
      extractor.release()
      if (!success) output.delete()
    }
  }

  companion object {
    private const val MAX_DURATION_US = 5L * 60 * 1_000_000
    private const val MAX_PCM_BYTES = 120L * 1024 * 1024
  }
}
