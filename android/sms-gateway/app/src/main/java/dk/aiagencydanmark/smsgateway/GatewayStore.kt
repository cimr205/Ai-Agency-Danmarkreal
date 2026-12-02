package dk.aiagencydanmark.smsgateway

import android.content.Context

/** Pairing state and last status, kept in private app storage only. */
class GatewayStore(context: Context) {
    private val prefs = context.getSharedPreferences("gateway", Context.MODE_PRIVATE)

    var endpoint: String
        get() = prefs.getString("endpoint", null) ?: BuildConfig.DEFAULT_ENDPOINT
        set(value) = prefs.edit().putString("endpoint", value).apply()

    var token: String?
        get() = prefs.getString("token", null)
        set(value) = prefs.edit().putString("token", value).apply()

    var status: String
        get() = prefs.getString("status", "") ?: ""
        set(value) = prefs.edit().putString("status", value).putLong("status_at", System.currentTimeMillis()).apply()

    val statusAt: Long get() = prefs.getLong("status_at", 0L)

    var sentCount: Int
        get() = prefs.getInt("sent_count", 0)
        set(value) = prefs.edit().putInt("sent_count", value).apply()

    var failedCount: Int
        get() = prefs.getInt("failed_count", 0)
        set(value) = prefs.edit().putInt("failed_count", value).apply()

    val isPaired: Boolean get() = !token.isNullOrBlank()

    fun forget() {
        prefs.edit().remove("token").apply()
    }
}
