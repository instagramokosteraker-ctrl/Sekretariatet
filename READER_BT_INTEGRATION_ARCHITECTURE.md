# SPORTident Reader BT - arkitekturförslag

## Status

Arkitekturgranskning endast. Ingen implementation ingår i detta dokument.

## Mål

Tillåt SPORTident Reader BT som ett alternativ SI-läsartransport för:

- Direktanmälan
- Startfålla
- Målavläsning
- Registreringsbrickor

Reader BT ska vara ett separat transportlager. Befintlig Web Serial/WebUSB-logik ska inte ändras.

## Sammanfattning

Reader BT kan användas via Web Bluetooth i Chrome, Edge och Android Chrome. För iPhone/iPad krävs en native BLE-brygga, eftersom Safari och installerade iOS-PWA:er inte stödjer Web Bluetooth.

Reader BT ska inte integreras i `sportidentWebSerial.ts`. En egen adapter ska:

- ansluta till Reader BT över GATT
- tolka Reader BT-meddelanden
- sätta ihop segmenterade notifieringar
- normalisera avläsningen till `FullCardReadoutPayload`
- emitera samma registrerings- och statuscallbacks som USB-läsaren

Reader BT kan ersätta USB-läsaren för brickavläsning, men inte för radiokontroller, förvarningskontroller eller klassisk stationfunktion.

## Nuvarande arkitektur

Nuvarande readout-flöde är:

```text
Web Serial / WebUSB
  -> sportidentWebSerial.ts
  -> SI5/SI6/SI9-protokolltolkning
  -> FullCardReadoutPayload
  -> App.tsx
  -> readoutHistoryStore / offline queue / Firestore
```

### Transport och USB-antaganden

[sportidentWebSerial.ts](./src/services/sportidentWebSerial.ts) innehåller:

- Web Serial
- WebUSB för CP210x
- 38400/4800 baud
- CP210x-vendor requests
- SPORTident WAKEUP/STX/ETX/DLE/CRC-framing
- SI5/SI6/SI9-blockläsning
- Master-mode och pip
- Serial/WebUSB-status

Denna fil är både transport, protokollmotor och statuskälla.

### Datainträde

SI-brickdata går in genom:

1. Web Serial eller WebUSB i `sportidentWebSerial.ts`
2. SI5/SI6/SI9-parsning i [sportidentProtocol.ts](./src/services/sportidentProtocol.ts)
3. Normalisering till `FullCardReadoutPayload`
4. `onFullCardReadout` i [App.tsx](./src/App.tsx)
5. [readoutHistoryStore.ts](./src/services/readoutHistoryStore.ts)
6. [offlineReadoutQueue.ts](./src/services/offlineReadoutQueue.ts)
7. Firestore/serverinmatning

Appens transportoberoende readout-logik tar redan emot en normaliserad `FullCardReadoutPayload`.

### Befintliga callbacks

USB-adaptern exponerar:

- `onFullCardReadout(readout)`
- `onRegistrationCard(siNumber, cardSeries)`
- `onStatusChange(status)`

Reader BT ska använda samma callback-gränssnitt. Appen ska inte behöva veta vilken transport som skapade avläsningen.

## Föreslagen arkitektur

```text
USB-adapter                   Reader BT-adapter
sportidentWebSerial           sportidentReaderBt
        |                            |
        +------------+---------------+
                     |
             SiReaderCoordinator
                     |
       +-------------+--------------+
       |                            |
FullCardReadoutPayload    Registration-card event
       |
befintlig avläsningslogik
```

### Gemensam transportkoordinator

En ny koordinator ska:

- hålla reda på aktiv transport
- förhindra samtidig USB- och BT-anslutning
- exponera samma statusmodell
- vidarebefordra fullavläsningar
- vidarebefordra registreringsbrickor
- välja rätt transport vid anslutning

USB-adaptern ska vara innesluten i befintlig `sportidentWebSerial.ts`.

Reader BT ska vara en egen adapter:

```text
sportidentReaderBtProtocol.ts
sportidentReaderBtWebBluetooth.ts
sportidentReaderBtNative.ts
```

### Transportkontrakt

Både USB och Reader BT ska kunna emitera:

```ts
onFullCardReadout(readout: FullCardReadoutPayload)
onRegistrationCard(siNumber: number, cardSeries: SICardSeries)
onStatusChange(status: SiReaderStatus)
```

Reader BT ska dessutom kunna emitera:

```ts
onBatteryStatus(percent: number)
onReaderIdentity(name: string, serialNumber: number | null)
```

### FullCardReadoutPayload

Reader BT ska normaliseras till befintlig `FullCardReadoutPayload`:

- `siNumber`
- `cardSeries`
- `stationCode`
- `checkTimeSec`
- `startTimeSec`
- `finishTimeSec`
- `punches`
- `rawHex`
- `source`

Reader BT har ingen fysisk station code. Rekommenderad lösning:

- `stationCode = 1` som standard
- Gör station code konfigurerbar i UI
- Lägg till valfri Reader BT-identitet i payloaden

Förslag på metadata:

```ts
readerTransport: 'USB' | 'READER_BT'
readerName?: string
readerSerialNumber?: number
```

`source` ska utökas med:

```ts
'BLE_READER_BT'
```

## Reader BT GATT-profil

SPORTident Reader BT använder ett eget BLE-protokoll. Det är inte Classic SI-seriell framning.

### Settings service

- Service: `bd510001-6aec-4628-a146-f3e95bc49e62`
- Read settings: `bd510002-6aec-4628-a146-f3e95bc49e62`
- Write settings: `bd510003-6aec-4628-a146-f3e95bc49e62`

Write settings används för att sätta Reader BT i readout-läge.

### Card readout service

- Service: `bd510011-6aec-4628-a146-f3e95bc49e62`
- Card state: `bd510012-6aec-4628-a146-f3e95bc49e62`
- Card data: `bd510013-6aec-4628-a146-f3e95bc49e62`

Card state ger bricka in/ut och bricknummer.

Card data ger:

- komplett brickavläsning
- segmenterade meddelanden
- kvittens för avläst bricka

### Battery service

- Battery Service: `0000180f-0000-1000-8000-00805f9b34fb`
- Battery Level: `00002a19-0000-1000-8000-00805f9b34fb`

## Reader BT-protokolltranslation

Reader BT använder inte:

- WAKEUP
- STX/ETX
- DLE
- SI-CRC
- SI5/SI6/SI9-blockläsning

Den använder ett eget little-endian meddelandeformat:

- 4-byte meddelandehuvud
- message ID
- payload length
- payload
- segmenterade `0xA101`-meddelanden

Adapterns ansvar:

1. Hitta rätt GATT-services och characteristics
2. Prenumerera på Card state och Card data
3. Skriv startkommando till Write settings
4. Samla ihop segmenterade notifieringar
5. Tolka:
   - `0x1101` card state
   - `0x1102` minimal readout
   - `0x1103` complete readout
   - `0x1110` feedback
6. Dekodera SI8/9/10/11/SIAC-brickdata
7. Konvertera Reader BT-tid i vecka till sekunder efter midnatt
8. Skapa `FullCardReadoutPayload`
9. Kvittera avläst bricka på Card data

O-Tids publika implementation visar att detta kan göras som en separat adapter. Den har en separat Reader BT-protokollmotor och en gemensam `StationLink`-modell.

## Referensimplementation

O-Tid har en fungerande Reader BT-implementation som kan användas som arkitektonisk referens:

- [O-Tid repository](https://github.com/joelberring/otid)
- [O-Tids SPORTident-dokumentation](https://github.com/joelberring/otid/blob/main/docs/sportident.md)
- [Reader BT-controller](https://github.com/joelberring/otid/blob/main/apps/web/src/readout/reader-bt.ts)
- [Reader BT-protokoll](https://github.com/joelberring/otid/blob/main/packages/sportident/src/reader-bt.ts)
- [BLE-brygga för web och app](https://github.com/joelberring/otid/blob/main/apps/web/src/readout/bluetooth-api.ts)
- [Reader BT-tester med riktiga notifieringar](https://github.com/joelberring/otid/blob/main/apps/web/src/readout/reader-bt.test.ts)

O-Tid anger att protokollet utvunnits från en riktig Bluetooth-logg och har kontrollerats mot verkliga SI9- och SI11-brickor.

## Browserstöd

| Miljö | Web Bluetooth | Rekommendation |
|---|---|---|
| Chrome på dator | Ja | Direkt stöd |
| Edge på dator | Ja | Direkt stöd |
| Android Chrome | Ja | Direkt stöd |
| iPhone/iPad Safari | Nej | Native bridge krävs |
| Installerad iOS-PWA | Nej | Native bridge krävs |
| iOS native app | Ja via native BLE-plugin | Rekommenderad iOS-lösning |

Web Bluetooth kräver:

- HTTPS eller localhost
- En användaråtgärd som startar väljaren
- Bluetooth-tillstånd
- Reader BT i annonseringsläge

Safari på iPhone/iPad saknar native Web Bluetooth. En installerad PWA är fortfarande WebKit-baserad och kan inte använda CoreBluetooth.

För iPhone/iPad behöver appen därför:

- en native app eller
- en Capacitor/native wrapper som hostar webappen

En vanlig iOS-PWA kan inte få en native BLE-brygga.

## Native bridge för iOS

För iOS rekommenderas en native BLE-plugin som exponerar samma abstraktion som Web Bluetooth.

Exempel på gemensamt gränssnitt:

```ts
interface BluetoothLike {
  requestDevice(options): Promise<BluetoothDeviceLike>
}

interface BluetoothDeviceLike {
  name?: string
  gatt?: BluetoothServerLike
}
```

Native bridge ansvarar för:

- Bluetooth-tillstånd
- Device discovery
- GATT-connect
- Notification-listeners
- Write With Response
- Disconnect/reconnect
- Hex-konvertering

Reader BT-protokolltolkningen ska vara identisk i web och native. Den ska inte veta om transporten kommer från Web Bluetooth eller native BLE.

O-Tids `bluetooth-api.ts` visar ett lämpligt mönster:

- Web Bluetooth används i webbläsaren
- Native BLE används i appen
- Båda exponeras som `BluetoothLike`
- Reader BT-controller är gemensam

## UX-design

### Transportval

I Direktanmälan, Start och Avläsning ska det finnas två tydliga val:

```text
[ Anslut SI USB ]
[ Anslut SI BT ]
```

Alternativt kan en enda transportväljare användas, men två knappar ger tydligare stöd för olika fysiska enheter.

### iOS PWA

På iOS-PWA ska BT-knappen vara synlig men inaktiverad med förklaring:

```text
Reader BT kräver Sekretariatets native-app på iPhone/iPad.
```

### Anslutning

- USB: befintlig Web Serial/WebUSB-dialog
- BT: browser-/OS-väljare
- Anslutning startas från användarklick
- Visning av `Ansluter...` under väntan

### Reader BT-annons

Reader BT annonserar i cirka 20 sekunder. När den inte hittas ska felmeddelandet förklara:

```text
Sätt i SERVICE/OFF-instruktionskortet och försök igen inom 20 sekunder.
```

### Återanslutning

- Kort GATT-avbrott: automatisk retry
- Retry med ökande fördröjning
- Om Reader BT inte annonserar: instruera om SERVICE/OFF
- Efter sidladdning: användaren kan behöva välja Reader BT igen
- Native app kan återansluta med sparat device ID

### Frånkoppling

- Tydlig `Koppla från`-åtgärd
- Ingen automatisk reconnect efter explicit frånkoppling
- Status ska gå till `disconnected`

### Reader-identifikation

Visa:

- `Reader BT 1000298`
- Serialnummer
- Stable device ID internt
- USB vendor/product label för USB-läsare

Exempel:

```text
SI BT · Målutläsning · 78 %
```

### Batteristatus

Reader BT har standard Battery Service. Visa batterinivå i anslutningsmenyn:

- `78 %`
- `Batteri okänd` om tjänsten saknas

## Påverkade filer

### Nya filer

- `src/services/sportidentReaderBtProtocol.ts`
- `src/services/sportidentReaderBtWebBluetooth.ts`
- `src/services/sportidentReaderBtNative.ts`
- `src/services/sportidentHardware.ts`
- Tester för:
  - GATT-meddelanden
  - Segmentering
  - SI8/9/10/11/SIAC
  - Card state
  - Reconnect
  - Battery status

### Befintliga filer

- [src/types/sportident.ts](./src/types/sportident.ts)
  - `BLE_READER_BT`
  - Reader BT-status
  - Reader identity
  - Eventuell pCard/ComCard-typ
- [src/components/UsbStationBar.tsx](./src/components/UsbStationBar.tsx)
  - Byt till gemensam `SiReaderControl`
- [src/components/EntriesRegistrationView.tsx](./src/components/EntriesRegistrationView.tsx)
- [src/components/StartCorralView.tsx](./src/components/StartCorralView.tsx)
- [src/components/ReadoutDashboard.tsx](./src/components/ReadoutDashboard.tsx)
- [src/App.tsx](./src/App.tsx)
  - Koordinera USB och BT
  - Behåll befintliga avläsningscallbacks

### Lämnas orörda

- [src/services/sportidentWebSerial.ts](./src/services/sportidentWebSerial.ts)
- [src/services/sportidentProtocol.ts](./src/services/sportidentProtocol.ts)
- [src/services/readoutHistoryStore.ts](./src/services/readoutHistoryStore.ts)
- [src/services/offlineReadoutQueue.ts](./src/services/offlineReadoutQueue.ts)
- Server-/Firestore-inmatning

De befintliga transportoberoende lagren behöver bara ta emot samma `FullCardReadoutPayload`.

## Begränsningar

Reader BT är inte en full ersättning för USB-stationer:

- Ingen radiokontroll
- Ingen förvarningskontroll
- Ingen klassisk `0xD3`-punch
- Ingen SI-Card 5/6
- Ingen station clock/master-mode
- Ingen BSF/BSM/SRR-funktionalitet

Reader BT är lämplig som:

- brickavläsare
- registreringsläsare
- startfållaläsare
- målavläsare

Den är inte lämplig som radiostation eller förvarningsstation.

## Implementationsestimat

| Område | Estimat |
|---|---|
| Reader BT-protokoll och segmentering | 2–3 dagar |
| Web Bluetooth-adapter | 1–2 dagar |
| Gemensam coordinator och statusmodell | 1–2 dagar |
| UI för USB/BT-val och reconnect | 2–3 dagar |
| iOS native bridge/native app | 4–7 dagar |
| Fysisk hårdvaruverifiering och edge cases | 3–5 dagar |

Rimlig total uppskattning:

- Web/Android: **7–10 dagar**
- Full iOS/native-support: **10–15 dagar**

## Rekommendation

Implementera Reader BT som en separat transportadapter som normaliserar till befintlig `FullCardReadoutPayload`.

Behåll all nuvarande USB/Web Serial-logik orörd och introducera en gemensam hardware-koordinator först.

För iPhone/iPad ska en native BLE-brygga vara en explicit del av lösningen. En vanlig Safari-PWA eller installerad iOS-PWA räcker inte.
