# SPORTident Reader BT - arkitekturförslag

## Status

Den ursprungliga arkitekturgranskningen föreslog separat Reader BT-transport.
Web Bluetooth-adaptern finns nu i `src/services/sportidentReaderBt.ts` och
används i Direktanmälan, Startfålla och mål-/avläsningsvyn. Native iOS-app och
CoreBluetooth ingår inte i produktplanen; iOS-användare hänvisas till Bluefy.

## Mål

Tillåt SPORTident Reader BT som ett alternativ SI-läsartransport för:

- Direktanmälan
- Startfålla
- Målavläsning
- Registreringsbrickor

Reader BT ska vara ett separat transportlager. Befintlig Web Serial/WebUSB-logik ska inte ändras.

## Sammanfattning

Reader BT använder Web Bluetooth i Chrome, Edge och Android Chrome. På iPhone
och iPad är Bluefy den avsedda Web Bluetooth-lösningen; Safari och installerade
iOS-PWA:er saknar Web Bluetooth. Bluefy behöver verifieras mot fysisk hårdvara.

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
| iPhone/iPad Safari | Nej | Använd Bluefy |
| Installerad iOS-PWA | Nej | Använd Bluefy |
| Bluefy på iOS | Web Bluetooth (målplattform) | Verifiera med fysisk Reader BT |

Web Bluetooth kräver:

- HTTPS eller localhost
- En användaråtgärd som startar väljaren
- Bluetooth-tillstånd
- Reader BT i annonseringsläge

Safari på iPhone/iPad och installerade iOS-PWA:er saknar Web Bluetooth.
Bluefy är den avsedda iOS-miljön: den ska använda samma `navigator.bluetooth`-
transport och Reader BT-protokoll som övriga webbläsare, utan native-brygga.
Verifiera annonsering, GATT-anslutning, notifieringar och skrivning mot fysisk
Reader BT i Bluefy; automatiska parser-/adaptertester bekräftar inte iOS-
webbläsarens BLE-kompatibilitet.

## UX-design

### Transportval

I Direktanmälan, Start och Avläsning ska det finnas två tydliga val:

```text
[ Anslut SI USB ]
[ Anslut SI BT ]
```

Alternativt kan en enda transportväljare användas, men två knappar ger tydligare stöd för olika fysiska enheter.

### iOS

Hänvisa iOS-användare till Bluefy. Safari och installerade iOS-PWA:er saknar
Web Bluetooth och stöds därför inte för Reader BT.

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

Den ursprungliga planen för separata protokoll- och native-adapterfiler är
ersatt av den befintliga `src/services/sportidentReaderBt.ts`, som innehåller
Web Bluetooth-transport och protokollhantering.

### Befintliga integrationspunkter

- [src/services/sportidentReaderBt.ts](./src/services/sportidentReaderBt.ts)
  - Web Bluetooth-anslutning, GATT notifieringar, protokollparsning och
    normalisering till `FullCardReadoutPayload`
- [src/components/EntriesRegistrationView.tsx](./src/components/EntriesRegistrationView.tsx)
- [src/components/StartCorralView.tsx](./src/components/StartCorralView.tsx)
- [src/components/ReadoutDashboard.tsx](./src/components/ReadoutDashboard.tsx)
- [src/App.tsx](./src/App.tsx)
  - Reader BT återanvänder samma readout-ingång och lagringsflöde som USB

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

Web Bluetooth-adapter och UI-flöden finns. Återstående arbete för Bluefy är
fysisk kompatibilitetsverifiering och eventuella Bluefy-specifika korrigeringar.
Ingen native iOS-implementation planeras.

## Rekommendation

Fortsätt använda Reader BT som separat Web Bluetooth-transport som normaliserar
till befintlig `FullCardReadoutPayload`. Behåll USB/Web Serial-logiken orörd.
För iPhone/iPad hänvisas användare till Bluefy; testa den faktiska Reader BT-
anslutningen där innan kompatibilitet utlovas.
