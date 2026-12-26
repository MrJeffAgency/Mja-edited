# mja-edited - Code Editor for Android and iOS

<p align="center">
  <img src="res/logo.png" width="220" alt="mja-edited">
</p>

<p align="center">
  <img src="res/app-preview.jpg" width="760" alt="mja-edited editor preview">
</p>

<p align="center">
  <a href="https://t.me/Mjaedited"><img src="https://img.shields.io/badge/Telegram-Join-2CA5E0?logo=telegram&logoColor=white" alt="Telegram"></a>
  
</p>

## • Overview

Welcome to mja-edited Editor - a powerful and versatile code editor for Android phones and tablets, iPhone and iPad. Whether you're working on HTML, CSS, JavaScript, or other programming languages, mja-edited empowers you to code on-the-go with confidence.

mja-edited is a web app running in a native WebView shell, with its own native service bridge. Both platforms share the same editor, settings and plugin APIs: Android uses Java/Kotlin native services, and iOS uses Swift native services.

## • Features

- Edit and create websites, and instantly preview them in a browser.
- Seamlessly modify source files for various languages like Python, Java, JavaScript, and more.
- Built-in javascript console
- S/FTP and SSH terminal integration
- Built-in terminal (Alpine Linux) on Android and iOS
- Enjoy multi-language editing support with easy management tools.
- Enjoy a large collections of community plugins to enhance your coding experience.

## • Installation

You can get mja-edited Editor from popular platforms:

[<img src="https://play.google.com/intl/en_us/badges/images/generic/en-play-badge.png" alt="Get it on Google Play" height="60">](https://play.google.com/store/apps/details?id=com.mjaedited.appfree)

You can also download the latest test build directly from the [debug APK release](https://github.com/mrjeffagency/mja-edited/releases/tag/v1.13.10-debug).

### F-Droid

[<img src="https://fdroid.gitlab.io/artwork/badge/get-it-on.png" alt="Get it on F-Droid" height="60">](https://fdroid.link/#https://mrjeffagency.github.io/Mja-edited/fdroid/repo?fingerprint=7e6c313936c7251b6a954263c21dbdbbdc4e7670cf89452ff31e8ed671464527)

To add the repository manually, open F-Droid → Settings → Repositories and use:

- Address: `https://mrjeffagency.github.io/Mja-edited/fdroid/repo`
- Fingerprint: `7E:6C:31:39:36:C7:25:1B:6A:95:42:63:C2:1D:BD:BB:DC:4E:76:70:CF:89:45:2F:F3:1E:8E:D6:71:46:45:27`

## • Project Structure

<pre>
mja-edited/
|
|- src/                   - Application source, index.html, language files, and resources
|  |- native/             - TypeScript native APIs and shared bridge
|  |- platforms/          - Android and iOS bridge transports
|
|- platforms/android/     - Native Android app, services, resources, and Gradle wrapper
|- platforms/ios/         - iOS app, native services (runner/lib), terminal runtime, and tests
|
|- tests/                 - Unit tests (Vitest)
|- docs/                  - Platform notes (iOS port, iOS advertising)
|- dev/                   - CLI tools for building, string manipulation, and more
</pre>

Rspack builds `src/` into `platforms/android/app/src/main/assets/bundle/` or
`platforms/ios/runner/bundle/`. These generated directories are git-ignored and
contain the HTML, static assets, and compiled scripts.

## • Multi-language Support

Enhance mja-edited's capabilities by adding new languages easily. Just create a file with the language code (e.g., en-us for English) in [`src/lang/`](src/lang/) and include it in [`src/lib/lang.js`](src/lib/lang.js). Manage strings across languages effortlessly using utility commands:

```shell
npm run lang add
npm run lang remove
npm run lang search
npm run lang update
```

## • Contributing & Building the Application

Clone the repository, then install dependencies with `npm ci`. Build scripts live in `dev/`.

- **Android:** set `package.json.androidPackageId` to `com.mjaedited.app` (paid) or `com.mjaedited.appfree` (free), then run `npm run build -- dev apk`. Paid builds exclude AdMob and its SDKs. Android builds use Java 26, the Gradle 9.8 RC3 wrapper and Android Gradle Plugin 9.4.1.
- **iOS:** copy `platforms/ios/Config.xcconfig.example` to `platforms/ios/Config.xcconfig` on a new checkout and keep only local signing settings in it. Then run `npm run build -- ios dev` for a simulator build, or `npm run dev:ios -- --target=<simulator-UUID>` for live reload. iOS has one free app whose bundle ID comes from `package.json.appleAppId`, built with the `runner` scheme. Version, build number, display name and bundle ID are synced into the Xcode project from `package.json` by `dev/sync.js` on every build.

See [CONTRIBUTING.md](CONTRIBUTING.md) for detailed setup, build and test instructions, [docs/ios-port.md](docs/ios-port.md) for iOS platform notes, and [docs/ios-advertising.md](docs/ios-advertising.md) for the iOS advertising setup.

The iOS terminal runs ARM64 Alpine Linux in an emulator behind the same terminal UI and AXS server as Android. See [its runtime sources, build requirements, and compatibility limits](platforms/ios/Alpine/README.md).

## • Contributors

<a href="https://github.com/mrjeffagency/mja-edited/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=mrjeffagency/mja-edited" />
</a>

## • Developing a Plugin for mja-edited

For comprehensive documentation on creating plugins for mja-edited Editor, visit the [repository](https://github.com/mrjeffagency/mja-edited).

For plugin development information, refer to the [mja-edited plugin documentation](https://github.com/mrjeffagency/mja-edited#readme).

## Star History

<a href="https://star-history.com/#mrjeffagency/mja-edited&Date">
 <picture>
   <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=mrjeffagency/mja-edited&type=Date&theme=dark" />
   <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/svg?repos=mrjeffagency/mja-edited&type=Date" />
   <img alt="Star History Chart" src="https://api.star-history.com/svg?repos=mrjeffagency/mja-edited&type=Date" />
 </picture>
</a>
