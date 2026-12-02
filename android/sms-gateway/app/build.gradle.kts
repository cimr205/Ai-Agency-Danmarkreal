plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "dk.aiagencydanmark.smsgateway"
    compileSdk = 34

    defaultConfig {
        applicationId = "dk.aiagencydanmark.smsgateway"
        minSdk = 26
        // Kept at 34: Android 15 limits dataSync foreground services to six
        // hours a day for apps that target 35.
        targetSdk = 34
        versionCode = 1
        versionName = "1.0.0"
        buildConfigField(
            "String",
            "DEFAULT_ENDPOINT",
            "\"https://vbxlpxhvojlaisxcipyh.supabase.co/functions/v1/sms-gateway\"",
        )
    }

    signingConfigs {
        // CI passes a stable keystore so updates install over the old app.
        // Without it the build falls back to the debug key.
        create("release") {
            val path = System.getenv("SMS_GATEWAY_KEYSTORE_PATH")
            if (!path.isNullOrBlank()) {
                storeFile = file(path)
                storePassword = System.getenv("SMS_GATEWAY_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("SMS_GATEWAY_KEY_ALIAS")
                keyPassword = System.getenv("SMS_GATEWAY_KEY_PASSWORD")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = if (System.getenv("SMS_GATEWAY_KEYSTORE_PATH").isNullOrBlank()) {
                signingConfigs.getByName("debug")
            } else {
                signingConfigs.getByName("release")
            }
        }
    }

    buildFeatures {
        buildConfig = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }
}
