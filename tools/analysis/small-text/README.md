Dec 28: how GEShot.SMALL (the number shapes for split-screen screenshots) was learnt. Kept as run, paths in /tmp and /mnt and all.
Order: mk.py (shrinks full-size screenshots to 57%), tr.js (reads both, labels each digit), fit.js (shapes; `all` = every picture, else half),
put.py <json> (writes them into ge-shot.js), ev.js (score on the other half). tr.js took extra digits from the History rows' pictures through a
`yc` on each row (its centre height) that readHistory no longer returns: add it back before a retrain.
The screenshots themselves were chat uploads and are not kept; two split-screen ones are in tests/fixtures.
