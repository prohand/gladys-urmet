# Urmet

Steuern Sie Ihre **Urmet-CallMe**-Sprechanlagen mit Gladys: Erfahren Sie, wenn jemand an der Außenstation klingelt, und öffnen Sie Tür oder Tor aus Gladys, einem Dashboard oder einer Szene.

Die Integration nutzt denselben Onlinedienst wie die **CallMe**-App von Urmet (die Urmet-Cloud). Sie wird von Urmet weder herausgegeben noch unterstützt.

## Voraussetzungen

- Eine Urmet-Sprechanlage, die mit der **CallMe**-App verbunden ist (Ipercom oder eine aktuelle 2Voice 1760) und auf Ihrem Telefon bereits funktioniert.
- E-Mail-Adresse und Passwort Ihres CallMe-Kontos.
- Für das Klingeln: die Rufumleitung an Ihrer Innenstation aktiviert (Modus „remote“), wie für den Empfang der Anrufe in der App.

## Installation

1. Öffnen Sie in Gladys **Integrationen** und dann den Store der externen Integrationen.
2. Suchen Sie **Urmet** und klicken Sie auf **Installieren**.
3. Warten Sie, bis der Container gestartet ist: Die Integration erscheint in der Liste.

## Konfiguration

Im Reiter **Konfiguration** der Integration:

- **E-Mail** und **Passwort**: die Ihres Urmet-CallMe-Kontos;
- **Klingel empfangen**: meldet das Klingeln der Außenstationen (standardmäßig aktiv). Gladys nimmt den Anruf nie an: Ihre Telefone klingeln wie gewohnt;
- **Aktualisierungsintervall**: wie oft die Urmet-Cloud gelesen wird (Namen der Sprechanlagen, Stromausfälle), standardmäßig 10 Minuten.

Speichern Sie: Die Integration verbindet sich und zeigt ihren Zustand an. Die Schaltfläche **Verbindung testen** nennt die Anzahl der gefundenen Sprechanlagen und Eingänge.

## Geräte

Jede Sprechanlage (jede Wohnung Ihres Kontos) erscheint im Reiter **Erkennung** als „Urmet …“. Fügen Sie sie hinzu, um Folgendes zu erhalten:

- eine **Klingel**, die beim Klingeln auf 1 springt und einige Sekunden später auf 0 zurückgeht;
- einen **Taster** für jede Tür und jedes Tor, das Ihre Wohnung öffnen kann. Ein Druck öffnet den Türöffner (es gibt keinen Zustand offen/geschlossen zum Zurücklesen).

Ein „Cloud“-Abzeichen zeigt, dass die Verbindung zu Urmet funktioniert; es wird „nicht erreichbar“, wenn die Verbindung unterbrochen ist, und zeigt einen orangen Punkt, wenn Urmet einen Ausfall der Hauptstromversorgung der Sprechanlage meldet.

## Szenen und Dashboards

**Szenenauslöser**

- **Klingeln an der Sprechanlage**: Jemand hat geklingelt. Filter nach Sprechanlage möglich. Variablen: Name der Sprechanlage, Anrufer, Außenstation.
- **Stromversorgung der Sprechanlage geändert**: Urmet meldet einen Stromausfall oder dessen Ende. Filter: Sprechanlage, Art der Änderung.

**Szenenaktionen**

- **Tür der Sprechanlage öffnen**: Wählen Sie die Sprechanlage, Tür oder Tor und den Eingang (Name oder Nummer, leer für den ersten). Ergebnisse: `opened` (Öffnen erfolgreich) und der Name des Eingangs.
- **Urmet-Sprechanlagen aktualisieren**: liest die Cloud sofort. Ergebnisse: verbunden, Anzahl der Sprechanlagen, Anzahl der Stromausfälle.

**Widget „Urmet-Sprechanlagen“**

Es zeigt den Zustand jeder Sprechanlage (online, Stromausfall, nicht erreichbar), das letzte Klingeln und bis zu vier Öffnungstasten (vor dem Öffnen wird eine Bestätigung verlangt). Eine Einstellung beschränkt es auf eine Sprechanlage.

## Einschränkungen

- Alles läuft über die Urmet-Cloud: ohne Internet weder Klingeln noch Öffnen.
- Kamerabild und Gespräch werden nicht unterstützt.
- 2Voice-Sprechanlagen, die nicht per Nachricht öffnen können (alte Firmware, Modelle 1083), erhalten nur die Klingel.

## Hilfe

Eine Frage oder ein Problem? Fragen Sie im [Forum der Gladys-Community](https://community.gladysassistant.com) oder eröffnen Sie ein Issue im [GitHub-Repository](https://github.com/prohand/gladys-urmet/issues).
