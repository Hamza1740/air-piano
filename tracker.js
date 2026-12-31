// Runs the hand tracking model in a worker, so that showing the page never delays it. A classic worker, because
// MediaPipe's loader needs `importScripts`. main.js starts it and says what its messages mean.

let landmarker;

async function load(folder) {
  const { FilesetResolver, HandLandmarker } = await import(`${folder}/vision_bundle.mjs`);
  const files = await FilesetResolver.forVisionTasks(folder);
  const create = (delegate) => HandLandmarker.createFromOptions(files, {
    baseOptions: { modelAssetPath: `${folder}/hand_landmarker.task`, delegate },
    runningMode: 'VIDEO',
    numHands: 2,
  });
  landmarker = await create('GPU').catch((error) => {
    console.warn('GPU hand tracking is unavailable, using the CPU.', error);
    return create('CPU');
  });
}

onmessage = async ({ data: { folder, picture, now } }) => {
  try {
    if (folder) {
      await load(folder);
      postMessage({ ready: true });
    } else {
      const { landmarks } = landmarker.detectForVideo(picture, now);
      postMessage({ now, landmarks, picture }, [picture]); // the page draws the hands over the picture they are from
    }
  } catch (error) {
    console.error(error);
    postMessage({ failed: true });
  }
};
