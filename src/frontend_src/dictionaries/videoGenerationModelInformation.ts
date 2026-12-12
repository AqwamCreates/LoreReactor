// src/frontend_src/dictionaries/videoGenerationModelInformation.ts

// ⚠️ IMPORTANT! Video generation is asynchronous. Submit a job to the endpoint below,
// then poll the job status URL returned in the response until completion.
export const cloudVideoEndpoints: Record<string, string> = {
    'OpenRouter': 'https://openrouter.ai/api/v1/videos',
};

export const cloudVideoPollEndpoints: Record<string, string> = {
    'OpenRouter': 'https://openrouter.ai/api/v1/videos/{jobId}',
};

export const cloudVideoModelEndpoints: Record<string, string> = {
    'OpenRouter': 'https://openrouter.ai/api/v1/videos/models',
};

/**
 * OpenRouter video models that do not take reference images (`input_references`). The video catalog has no field for this,
 * so models known to refuse them can be listed here by slug, for example 'author/model-name'. A model that is not listed
 * but refuses them anyway is handled when the request is submitted (see VideoGenerationModelEngine.generate).
 */
export const VIDEO_MODELS_WITHOUT_REFERENCES: ReadonlySet<string> = new Set<string>([]);