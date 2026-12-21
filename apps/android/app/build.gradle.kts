plugins {
    id("com.android.application")
}

val appUrl = providers.gradleProperty("gabyAppUrl").orElse("").get().trim()

android {
    namespace = "id.garasihobby.gaby"
    compileSdk = 35
    buildToolsVersion = "35.0.0"

    defaultConfig {
        applicationId = "id.garasihobby.gaby"
        minSdk = 26
        targetSdk = 35
        versionCode = 2
        versionName = "0.1.1"
        buildConfigField(
            "String",
            "APP_URL",
            "\"${appUrl.replace("\\", "\\\\").replace("\"", "\\\"")}\""
        )
    }

    buildFeatures {
        buildConfig = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}
