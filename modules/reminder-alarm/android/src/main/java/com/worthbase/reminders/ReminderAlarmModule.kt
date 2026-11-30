package com.worthbase.reminders

import android.app.AlarmManager
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class ReminderAlarmModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("WorthBaseReminderAlarm")

    Function("canScheduleExactAlarms") {
      val context = requireNotNull(appContext.reactContext)
      val manager = requireNotNull(context.getSystemService(AlarmManager::class.java))
      Build.VERSION.SDK_INT < Build.VERSION_CODES.S || manager.canScheduleExactAlarms()
    }

    AsyncFunction("openSettings") {
      val activity = requireNotNull(appContext.currentActivity)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        val uri = Uri.fromParts("package", activity.packageName, null)
        activity.startActivity(Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, uri))
      }
      Unit
    }.runOnQueue(Queues.MAIN)
  }
}
