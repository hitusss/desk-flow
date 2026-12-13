# IDÅSEN / LINAK Bluetooth height limits

**Treat 62–127 cm as an IDÅSEN default, not a range discovered over Bluetooth.** The implementations reviewed can read live position and, on some panels, a base offset. I found no verified BLE query for both physical endpoints or both configured stops on the original IDÅSEN controller.

- **Live position:** LINAK Reference Output (`99fa0021…`) reports current extension in 0.1 mm units and speed, not minimum and maximum. [newAM/idasen](https://github.com/newAM/idasen/blob/main/idasen/__init__.py) adds a fixed 62 cm to the extension and validates targets against fixed 62 and 127 cm bounds.
- **Base offset:** [linak-controller](https://github.com/rhyst/linak-controller/blob/b46756231ed2ef5764c43bfc4c81f40b23cdc8ec/linak_controller/gatt.py) requests `7f 81 00` on `99fa0011…` and [decodes one height](https://github.com/rhyst/linak-controller/blob/b46756231ed2ef5764c43bfc4c81f40b23cdc8ec/linak_controller/desk.py). This is the stored floor height at zero extension, not a measured lower stop. On a [DPG1M](https://github.com/gomi-source/linak-dpg#units-and-reference-frames), changing it affects the displayed height, not travel.
- **Travel:** [IKEA’s IDÅSEN measurements](https://www.ikea.com/gb/en/p/idasen-desk-sit-stand-brown-beige-s89280969/) imply 65 cm of travel (127 − 62). Adding 65 cm to a reported base estimates the top only if that desk has this stroke.
- **Configured stops:** [LINAK’s DPG manual, pp. 18–19](https://cdn.linak.com/-/media/files/user-manual-source/en/deskline-dpg-desk-panels-and-desk-control-app-user-manual-eng.pdf) describes separate lower and upper limits that can narrow travel. [Desk Connect](https://cdn.linak.com/-/media/files/data-sheet-source/en/desk-connect-app-data-sheet-eng.pdf) can set limits on supported hardware; the data sheet does not specify how to read them back.

## Hardware check

One connected LINAK desk returned `01 02 23 01` for capabilities (`7f 80 00`) and `01 03 01 5c 18` for the base offset (`7f 81 00`) via notifications on `99fa0011…`. The final two offset bytes decode to 6,236 hundredths of a centimetre (62.36 cm). Position was `3b 03 00 00` before and after the queries: 8.27 cm extension and zero speed. That gives a calibrated reading of 70.63 cm, versus 70.27 cm using the fixed 62 cm base. No movement or settings changes were requested.

A direct GATT read after writing `7f 81 00` also returned `01 03 01 5c 18` without a notification subscription. [Desk Flow](../packages/controllers/src/idasen.ts) uses this sequence on each connection. It accepts a five-byte response starting with `01 03 01` and a base of 50–80 cm. This is an application plausibility check, not a LINAK specification. Missing support, a failed query or an invalid reply leaves the default base in use.

Neither reply established the physical endpoints or configured stops. The desk model, actual floor height and travel were not independently verified.
