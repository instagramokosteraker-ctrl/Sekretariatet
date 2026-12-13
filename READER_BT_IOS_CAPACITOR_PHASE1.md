# Reader BT iOS / Capacitor — Phase 1

## Status and scope

PasserSI now has a Capacitor 9 shell in `ios/`, built from the existing Vite
`dist` output. `capacitor.config.ts` uses `com.passersi.app` as a provisional
bundle identifier; confirm that it is owned and unique before signing or
distribution. The generated Xcode target specifies iOS 16.0.

Platform classification is centralized in `src/platform/appPlatform.ts`:

- ordinary browsers, including Android Chrome: `browser`
- Capacitor Android: `android`
- Capacitor iOS: `ios-native`

The React UI and in-app navigation are shared. PWA service-worker registration
and development cleanup run only in browsers, not inside Capacitor. USB/Web
Serial and the existing Reader BT Web Bluetooth adapter remain separate and
unchanged.

Native BLE is **not implemented and unavailable** in this phase. The type-only
contract in `src/services/readerBtNativeBle.ts` describes a future Capacitor
bridge backed by CoreBluetooth for device connection, GATT notifications,
writes, and disconnect events. A future adapter must pass notification bytes
to the existing `ReaderBtAssembler`, `parseReaderBtCardState`, and
`parseReaderBtCompleteReadout`; it must not fork or modify the protocol parser.
No native BLE plugin has been installed or registered, and no Bluetooth
permission prompt is configured.

## iOS build requirements and workflow

Capacitor sync/build steps:

```sh
npm run build
npx cap sync ios
npm run cap:open:ios
```

Building, signing, simulator use, and device deployment require macOS with a
compatible Xcode/iOS SDK and an Apple development team. The generated shell
uses Swift Package Manager. This Windows environment can generate/sync the
shell and run the web build, but cannot compile or run the Xcode project.
Reader BT hardware testing requires a physical iPhone and Reader BT; the
iOS Simulator cannot verify real CoreBluetooth behavior.

For temporary live reload, configure a developer-machine LAN URL in the local
Capacitor `server.url` setting and remove it before release. Do not commit a
developer IP or ship a `server.url` that turns the native app into a remote-web
wrapper. Release builds should load bundled `dist` assets.

## Bluetooth permissions and native plugin options

Before implementing iOS CoreBluetooth, add a clear
`NSBluetoothAlwaysUsageDescription` to `ios/App/App/Info.plist`, handle
powered-off, denied, and unsupported states, and request access only when the
user starts a connection. iOS CoreBluetooth scanning does not require Android's
location permission. If an Android BLE shell is later added, Android 12+
requires runtime `BLUETOOTH_SCAN` and `BLUETOOTH_CONNECT`; older supported
Android versions may require location permission for scanning.

Native BLE implementation options remain:

1. Evaluate `@capacitor-community/bluetooth-le` (its package metadata declares
   Capacitor 8+ peer support) for iOS CoreBluetooth and Android BLE. Verify the
   Reader BT service/characteristic profile, notification ordering,
   write-with-response ACK behavior, permission handling, and device support
   before adoption.
2. Implement a project-owned Capacitor plugin in Swift using
   `CBCentralManager` and `CBPeripheral` for tighter control over the Reader BT
   GATT profile, lifecycle, and error mapping. The TypeScript contract in
   `src/services/readerBtNativeBle.ts` is a starting point only; no Swift BLE
   plugin exists yet.

Do not install either BLE option or add native permissions until that decision
is approved and native transport implementation is scheduled.

## Browser and application behavior

Browser runtime detection remains the default outside a native Capacitor
container. The Web Bluetooth adapter continues to use `navigator.bluetooth`;
this phase does not change its connection flow or parsing. USB/Web Serial code
and readout callbacks are not modified. The Capacitor iOS shell cannot use
Web Bluetooth as a substitute for CoreBluetooth; Reader BT stays unavailable
there until a native plugin and adapter are implemented.

The shell packages the existing React application; it does not yet make every
authenticated workflow production-ready in a native WebView. Existing API
requests use relative `/api` URLs and Google authentication uses
`signInWithPopup`. Native end-to-end use will need an explicit trusted API base
URL and a native-compatible sign-in/redirect flow. These are separate follow-up
items and have not been changed in Phase 1.

## Validation and platform limitations

- `npm run lint` — passed.
- `npm run build` — passed; existing Vite native-config and chunk-size
  warnings remain.
- Focused platform detection and Reader BT parser/adapter tests — passed.
- Capacitor iOS project generation — passed with `npx cap add ios`.
- Xcode build/device test — not run; Xcode is unavailable on Windows.
- Native BLE communication — intentionally not implemented or available.
