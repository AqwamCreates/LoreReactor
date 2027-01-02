// src/frontend_src/utilities/modelLoadArguments.ts
import type {
    LanguageModel,
    TextToSpeechModel,
    SpeechToTextModel,
    DecisionModel,
    ImageGenerationModel,
} from '../types';

type LlamaLoadableModel = LanguageModel | TextToSpeechModel | SpeechToTextModel | DecisionModel;

/**
 * Build llama-server CLI args from a model's parameters.
 * Shared across LanguageModel, TextToSpeechModel, SpeechToTextModel, and DecisionModel loaders.
 */
export function buildModelLoadArguments(model: LlamaLoadableModel): string[] {
    const params = ('parameters' in model && model.parameters) ? model.parameters : {};
    const args: string[] = [];

    if ('contextLength' in model && typeof model.contextLength === 'number') {
        args.push('-c', model.contextLength.toString());
    }

    // GPU layers
    const ngl = params.gpu_layers !== undefined ? Number(params.gpu_layers) : 99;
    args.push('-ngl', String(ngl));

    // Multi-modal projector / speech tokenizer
    if ('mmproj' in model && model.mmproj) args.push('--mmproj', String(model.mmproj));

    // LoRA adapter
    if ('lora' in model && model.lora) args.push('--lora', String(model.lora));

    // KV cache quantization
    if (params.cache_type_k) args.push('-ctk', String(params.cache_type_k));
    if (params.cache_type_v) args.push('-ctv', String(params.cache_type_v));

    // Split mode
    const splitMode = params.split_mode ? String(params.split_mode) : '';
    if (splitMode && splitMode !== 'layer') args.push('-sm', splitMode);

    // IK (in-context key caching)
    if (params.ik) args.push('-ik');

    // Speculative decoding
    const specType = params.spec_type ? String(params.spec_type) : '';
    if (specType && specType !== 'none') args.push('-st', specType);
    if (params.draft_max) args.push('-dm', String(params.draft_max));
    const draftModel = params.draft_model ? String(params.draft_model) : '';
    if (draftModel) args.push('-md', draftModel);
    if (params.gpu_layers_draft !== undefined) args.push('-ngld', String(params.gpu_layers_draft));
    const deviceDraft = params.device_draft ? String(params.device_draft) : '';
    if (deviceDraft) args.push('-devd', deviceDraft);

    // Parallelism & threading
    if (params.parallel && Number(params.parallel) > 1) args.push('-np', String(params.parallel));
    if (params.threads && Number(params.threads) > 0) args.push('-t', String(params.threads));
    if (params.threads_batch && Number(params.threads_batch) > 0) args.push('-tb', String(params.threads_batch));

    // Batch sizes
    if (params.batch_size && Number(params.batch_size) !== 1024) args.push('-b', String(params.batch_size));
    if (params.ubatch_size && Number(params.ubatch_size) !== 1024) args.push('-ub', String(params.ubatch_size));

    // Fit target
    const fitTarget = params.fit_target ? String(params.fit_target) : '';
    if (fitTarget) args.push('-fit', fitTarget);

    // Tensor split
    const tensorSplit = params.tensor_split ? String(params.tensor_split) : '';
    if (tensorSplit) args.push('-ts', tensorSplit);

    // Boolean flags
    if (params.cpu_moe) args.push('-cmoe');
    if (params.no_kv_offload) args.push('-nkvo');
    if (params.no_mmap) args.push('--no-mmap');
    if (params.mlock) args.push('--mlock');
    if (params.numa) args.push('--numa');

    // Extra flags (always appended last so they can override anything above)
    const extraFlags = params.extra_flags ? String(params.extra_flags) : '';
    if (extraFlags) args.push(...extraFlags.split(/\s+/));

    return args;
}

export function buildImageGenerationModelLoadArguments(model: ImageGenerationModel): string[] {
    const args: string[] = [];
    
    // Core Model Files
    if (model.model) args.push('-m', model.model);
    if (model.vae) args.push('--vae', model.vae);
    if (model.clipL) args.push('--clip_l', model.clipL);
    if (model.t5xxl) args.push('--t5xxl', model.t5xxl);
    if (model.languageModel) args.push('--languageModel', model.languageModel);
    if (model.taesd) args.push('--taesd', model.taesd);
    if (model.controlNet) args.push('--control-net', model.controlNet);
    if (model.loraDir) args.push('--lora-model-dir', model.loraDir);
    if (model.upscaleModel) args.push('--upscale-model', model.upscaleModel);
    
    // Generation Defaults (mapped to sd-server CLI flags)
    if (model.defaults) {
        if (model.defaults.rng) args.push('--rng', model.defaults.rng);
        if (model.defaults.samplingMethod) args.push('--sampling-method', model.defaults.samplingMethod);
        if (model.defaults.noiseSchedule) args.push('--scheduler', model.defaults.noiseSchedule);
        if (model.defaults.steps) args.push('--steps', String(model.defaults.steps));
        if (model.defaults.cfgScale) args.push('--cfg-scale', String(model.defaults.cfgScale));
        if (model.defaults.width) args.push('-W', String(model.defaults.width));
        if (model.defaults.height) args.push('-H', String(model.defaults.height));
        if (model.defaults.clipSkip) args.push('--clip-skip', String(model.defaults.clipSkip));
    }
    
    return args;
}