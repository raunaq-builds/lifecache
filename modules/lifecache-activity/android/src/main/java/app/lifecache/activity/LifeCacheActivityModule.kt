package app.lifecache.activity

import android.app.AppOpsManager
import android.app.usage.UsageEvents
import android.app.usage.UsageStatsManager
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Process
import android.provider.Settings
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class LifeCacheActivityModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  private fun hasUsageAccess(): Boolean {
    val ops = context.getSystemService(Context.APP_OPS_SERVICE) as AppOpsManager
    val mode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      ops.unsafeCheckOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), context.packageName)
    } else {
      @Suppress("DEPRECATION")
      ops.checkOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), context.packageName)
    }
    return mode == AppOpsManager.MODE_ALLOWED
  }

  override fun definition() = ModuleDefinition {
    Name("LifeCacheActivity")

    AsyncFunction("hasAccessAsync") { hasUsageAccess() }

    AsyncFunction("openSettingsAsync") {
      context.startActivity(Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }

    AsyncFunction("queryForegroundAsync") { from: Double, until: Double ->
      if (!hasUsageAccess()) throw SecurityException("Usage Access is not granted")
      if (!from.isFinite() || !until.isFinite() || from < 0 || until <= from) {
        throw IllegalArgumentException("Invalid activity query interval")
      }
      val manager = context.getSystemService(Context.USAGE_STATS_SERVICE) as UsageStatsManager
      val events = manager.queryEvents(from.toLong(), until.toLong())
        ?: throw IllegalStateException("Usage events unavailable while the device is locked")
      val result = ArrayList<Map<String, Any>>()
      val event = UsageEvents.Event()
      while (events.hasNextEvent()) {
        events.getNextEvent(event)
        val packageName = event.packageName
        // MOVE_TO_FOREGROUND is the API-21 name for ACTIVITY_RESUMED (value 1).
        @Suppress("DEPRECATION")
        if (event.eventType == UsageEvents.Event.MOVE_TO_FOREGROUND && !packageName.isNullOrBlank()) {
          result.add(mapOf("packageName" to packageName, "timestamp" to event.timeStamp.toDouble()))
        }
      }
      result
    }
  }
}
