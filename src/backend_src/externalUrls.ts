// src/backend_src/externalUrls.ts
export const GITHUB_API = {
  REPOS_BASE_URL: 'https://api.github.com/repos',
};

export const GITHUB_REPOSITORIES = {
  LLAMA_CPP: 'ggml-org/llama.cpp',
  LLAMA_CPP_FALLBACK_TAG: 'v0.4.1',
  MISTRAL_RS: 'EricLBuehler/mistral.rs',
  OLLAMA: 'ollama/ollama',
  LOCAL_AI: 'mudler/LocalAI',
  STABLE_DIFFUSION_CPP: 'leejet/stable-diffusion.cpp',
  OLLAYA: 'ollaya-dev/ollaya',
  FLIDE: 'OmniJev/Flide',
  LAYA: 'NandhaKishorM/laya',
  EXLLAMA_V2: 'turboderp-org/exllamav2',
  EXLLAMA_V3: 'turboderp-org/exllamav3',
  TRANSFORMERS: 'huggingface/transformers',
};

export const DIRECT_DOWNLOADS = {
  UV: {
    WINDOWS: 'uv-x86_64-pc-windows-msvc.zip',
    MACOS_ARM: 'uv-aarch64-apple-darwin.tar.gz',
    MACOS_X64: 'uv-x86_64-apple-darwin.tar.gz',
    LINUX_ARM: 'uv-aarch64-unknown-linux-gnu.tar.gz',
    LINUX_X64: 'uv-x86_64-unknown-linux-gnu.tar.gz',
    BASE_URL: 'https://github.com/astral-sh/uv/releases/latest/download',
  },
  MISTRAL_RS_INSTALLER: 'https://mistral.rs.dev/install.sh',
  OLLAMA_WINDOWS: 'https://ollama.com/download/ollama-windows-amd64.zip',
  OLLAYA_INSTALLER: 'https://ollaya.dev/install.sh',
  EXLLAMA_V2_GIT: 'git+https://github.com/turboderp-org/exllamav2.git',
  EXLLAMA_V3_GIT: 'git+https://github.com/turboderp-org/exllamav3.git',
  TRANSFORMERS_GIT: 'git+https://github.com/huggingface/transformers.git',
  FLIDE_GIT: 'git+https://github.com/OmniJev/Flide.git',
  LAYA_GIT: 'git+https://github.com/NandhaKishorM/laya.git',
};

export const TEXT_TO_SPEECH_MODELS = {
  BASE_URL: 'https://huggingface.co/mradermacher/Qwen3-TTS-12Hz-0.6B-Base-GGUF/resolve/main',
  MAIN_MODEL_FILE: 'Qwen3-TTS-12Hz-0.6B-Base.Q8_0.gguf',
  MMPROJ_VOICE_ENCODER_FILE: 'Qwen3-TTS-12Hz-0.6B-Base.mmproj-f16.gguf',
};