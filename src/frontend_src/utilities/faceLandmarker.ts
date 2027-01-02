// src/frontend_src/utilities/faceLandmarker.ts
// Face box and gaze from MediaPipe Face Landmarker. The library and the model are Apache-2.0.
import { FaceLandmarker } from '@mediapipe/tasks-vision';
import wasmLoaderPath from '@mediapipe/tasks-vision/vision_wasm_internal.js?url';
import wasmBinaryPath from '@mediapipe/tasks-vision/vision_wasm_internal.wasm?url';

const FACE_LANDMARKER_MODEL_URL =
    'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';

// How far the eyes have turned when the matching blendshape reads 1.0.
const EYE_YAW_RANGE_DEG = 30;
const EYE_PITCH_RANGE_DEG = 20;
const RADIANS_TO_DEGREES = 180 / Math.PI;

export interface FaceReading {
    /** Corners of the face box, as fractions of the frame. */
    x1: number;
    y1: number;
    x2: number;
    y2: number;
    /** Positive toward the right edge of the camera image. */
    yawDeg: number;
    /** Positive upward. */
    pitchDeg: number;
}

export function createFaceLandmarker(useGpu: boolean, modelAssetPath = FACE_LANDMARKER_MODEL_URL): Promise<FaceLandmarker> {
    return FaceLandmarker.createFromOptions(
        { wasmLoaderPath, wasmBinaryPath },
        {
            baseOptions: { modelAssetPath, delegate: useGpu ? 'GPU' : 'CPU' },
            runningMode: 'VIDEO',
            numFaces: 1,
            outputFaceBlendshapes: true,
            outputFacialTransformationMatrixes: true,
        },
    );
}

export function readFace(
    landmarker: FaceLandmarker,
    frame: HTMLVideoElement | HTMLCanvasElement,
    timestampMs: number,
): FaceReading | null {
    const result = landmarker.detectForVideo(frame, timestampMs);
    const points = result.faceLandmarks[0];
    const matrix = result.facialTransformationMatrixes[0]?.data;
    if (!points || !matrix) return null;

    let x1 = 1;
    let y1 = 1;
    let x2 = 0;
    let y2 = 0;
    for (const point of points) {
        x1 = Math.min(x1, point.x);
        y1 = Math.min(y1, point.y);
        x2 = Math.max(x2, point.x);
        y2 = Math.max(y2, point.y);
    }

    // The matrix is a column-major 4x4, so entries 8 to 10 are the direction the face points.
    const length = Math.hypot(matrix[8], matrix[9], matrix[10]) || 1;
    const headYawDeg = Math.atan2(matrix[8], matrix[10]) * RADIANS_TO_DEGREES;
    const headPitchDeg = Math.asin(matrix[9] / length) * RADIANS_TO_DEGREES;

    const scores = new Map(result.faceBlendshapes[0]?.categories.map((c) => [c.categoryName, c.score]));
    const score = (name: string) => scores.get(name) ?? 0;
    const eyeYaw = (score('eyeLookOutLeft') + score('eyeLookInRight') - score('eyeLookInLeft') - score('eyeLookOutRight')) / 2;
    const eyePitch = (score('eyeLookUpLeft') + score('eyeLookUpRight') - score('eyeLookDownLeft') - score('eyeLookDownRight')) / 2;

    return {
        x1: Math.max(0, x1),
        y1: Math.max(0, y1),
        x2: Math.min(1, x2),
        y2: Math.min(1, y2),
        yawDeg: headYawDeg + eyeYaw * EYE_YAW_RANGE_DEG,
        pitchDeg: headPitchDeg + eyePitch * EYE_PITCH_RANGE_DEG,
    };
}
