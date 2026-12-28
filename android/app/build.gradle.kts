import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// Release signing: android/keystore.properties (never committed).
val signing = Properties().apply {
    val f = rootProject.file("keystore.properties")
    if (f.exists()) f.inputStream().use { load(it) }
}

android {
    namespace = "app.lumen.iptv"
    compileSdk = 35

    defaultConfig {
        minSdk = 23
        targetSdk = 35
        versionCode = 11
        versionName = "1.9.0"
        buildConfigField("String", "UPDATE_BASE", "\"https://github.com/iFabruce/lumen-tv/releases/latest/download/\"")
    }

    // Two apps from the same code: the player (TV, phone, tablet) and the phone remote.
    flavorDimensions += "app"
    productFlavors {
        create("player") {
            dimension = "app"
            applicationId = "app.lumen.iptv"
            buildConfigField("boolean", "REMOTE_APP", "false")
            buildConfigField("String", "UPDATE_FILE", "\"update.json\"")
        }
        create("remote") {
            dimension = "app"
            applicationId = "app.lumen.remote"
            buildConfigField("boolean", "REMOTE_APP", "true")
            buildConfigField("String", "UPDATE_FILE", "\"update-remote.json\"")
        }
    }

    signingConfigs {
        if (signing.isNotEmpty()) {
            create("release") {
                storeFile = rootProject.file(signing.getProperty("storeFile"))
                storePassword = signing.getProperty("storePassword")
                keyAlias = signing.getProperty("keyAlias")
                keyPassword = signing.getProperty("keyPassword")
            }
        }
    }

    buildTypes {
        // Installs next to the signed app instead of replacing it.
        debug {
            applicationIdSuffix = ".debug"
            // Test server on the computer (adb reverse).
            buildConfigField("String", "UPDATE_BASE", "\"http://127.0.0.1:18081/\"")
        }
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            signingConfig = signingConfigs.findByName("release")
        }
    }

    buildFeatures { buildConfig = true }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }

    packaging { resources.excludes += "/META-INF/{AL2.0,LGPL2.1}" }
}

dependencies {
    val media3 = "1.5.1"
    "playerImplementation"("androidx.media3:media3-exoplayer:$media3")
    "playerImplementation"("androidx.media3:media3-exoplayer-hls:$media3")
    "playerImplementation"("androidx.media3:media3-ui:$media3")
    implementation("androidx.core:core:1.13.1")
    testImplementation("junit:junit:4.13.2")
}
