import type { cloudBackend, localBackend } from "../types";

export const localBackends: localBackend[] = [
    'stable-diffusion.cpp',
];

export const cloudBackends: cloudBackend[] = [
    'OpenRouter', 'NovelAI', 'Other',
];

// Image generation endpoints (synchronous)
export const cloudEndpoints: Record<string, string> = {
    'OpenRouter': 'https://openrouter.ai/api/v1/images',
    'NovelAI': 'https://image.novelai.net/ai/generate-image',
};

export const cloudImageModelEndpoints: Record<string, string> = {
    'OpenRouter': 'https://openrouter.ai/api/v1/images/models',
};

// Video generation moved to videoGenerationModelInformation.ts. These re-exports keep older imports working;
// delete them once nothing imports the video endpoints from this file any more.
export {
    cloudVideoEndpoints,
    cloudVideoPollEndpoints,
    cloudVideoModelEndpoints,
} from './videoGenerationModelInformation';

export const openAiCompatibleLocalBackends = new Set<string>([
    'stable-diffusion.cpp',
]);

// sd-server also exposes /sdapi/v1/txt2img for advanced users who need negative prompts,
// highres fix, and per-request LoRA tags that the OpenAI endpoint doesn't support.
export const sdapiCompatibleLocalBackends = new Set<string>([
    'stable-diffusion.cpp',
]);

export const requireCorsBypass = new Set<string>([
    'NVIDIA',
]);

export const backends = [...localBackends, ...cloudBackends];