package app.lifecache.messages

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.provider.Telephony
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class LifeCacheMessagesModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  private fun hasAccess(): Boolean =
    context.checkSelfPermission(Manifest.permission.READ_SMS) == PackageManager.PERMISSION_GRANTED

  override fun definition() = ModuleDefinition {
    Name("LifeCacheMessages")

    AsyncFunction("hasAccessAsync") { hasAccess() }

    AsyncFunction("queryInboxAsync") { from: Double, until: Double ->
      if (!hasAccess()) throw SecurityException("SMS permission is not granted")
      if (!from.isFinite() || !until.isFinite() || from < 0 || until <= from) {
        throw IllegalArgumentException("Invalid SMS query interval")
      }
      val columns = arrayOf(Telephony.Sms._ID, Telephony.Sms.DATE, Telephony.Sms.ADDRESS, Telephony.Sms.BODY)
      val selection = "${Telephony.Sms.DATE} >= ? AND ${Telephony.Sms.DATE} < ?"
      val args = arrayOf(from.toLong().toString(), until.toLong().toString())
      val result = ArrayList<Map<String, Any>>()
      val cursor = context.contentResolver.query(
        Telephony.Sms.Inbox.CONTENT_URI, columns, selection, args,
        "${Telephony.Sms.DATE} ASC, ${Telephony.Sms._ID} ASC"
      ) ?: throw IllegalStateException("SMS inbox is unavailable")
      cursor.use {
        val idColumn = it.getColumnIndexOrThrow(Telephony.Sms._ID)
        val dateColumn = it.getColumnIndexOrThrow(Telephony.Sms.DATE)
        val addressColumn = it.getColumnIndexOrThrow(Telephony.Sms.ADDRESS)
        val bodyColumn = it.getColumnIndexOrThrow(Telephony.Sms.BODY)
        while (it.moveToNext()) {
          result.add(mapOf(
            "id" to it.getLong(idColumn).toString(),
            "timestamp" to it.getLong(dateColumn).toDouble(),
            "address" to (it.getString(addressColumn) ?: ""),
            "body" to (it.getString(bodyColumn) ?: "")
          ))
        }
      }
      result
    }
  }
}
