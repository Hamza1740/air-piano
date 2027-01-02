# Air Piano

Play an invisible piano in front of your webcam. Tap your fingers in the air and each finger plays its own note.

- **Tap** a finger to play a note. Several fingers make a chord.
- **Swipe:** hold a finger down and sweep your hand sideways to run across the keys.
- **Move your hand** left or right for lower or higher notes, and **raise it** for the black keys.
- **Free play** gives each hand notes that fit together. **Full piano** gives you every key.

## Run it

You need Python 3, a webcam and Chrome. Browsers based on Firefox work too, a little slower.

```bash
git clone https://github.com/Hamza1740/air-piano.git
cd air-piano
npm start
```

Without npm, run `python3 -m http.server 8000 --bind 127.0.0.1` instead of `npm start`. Then open http://localhost:8000.

Sit about 60 cm from the camera in good light, with your whole hands in the picture. Plug a laptop in: on battery the sound comes later. Bluetooth headphones also make it late.

It also works on a phone: turn it on its side and stand it up at chest height. A phone opens the camera only on a page with `https`, so put the files on a web server that has it.

The video stays on your device.

## Tests

`npm test` needs Node.js and takes a few minutes. The tests use simulated hands, and recordings of one player's hands in `test/real-hands`: only the positions of hand points, no pictures, shared with the player's consent.

## Credits

- Hand tracking: [MediaPipe](https://github.com/google-ai-edge/mediapipe), Apache License 2.0. See `vendor/mediapipe/LICENSE`.
- Piano: [Salamander Grand Piano V3](https://archive.org/details/SalamanderGrandPianoV3) by Alexander Holm, [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/), shortened and compressed. See `samples/CREDITS.txt`.

## License

[MIT](LICENSE) for the code of this project. The hand tracking in `vendor/mediapipe` and the piano recordings in `samples` keep their own licenses, listed under Credits.
