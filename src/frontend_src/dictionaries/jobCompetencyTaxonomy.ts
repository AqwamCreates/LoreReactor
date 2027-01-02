// src/frontend_src/dictionaries/jobCompetencyTaxonomy.ts

export type RequirementLevel = 'required' | 'preferred' | 'optional';

export interface CompetencyItem {
  label: string;
  requirement: RequirementLevel;
}

export type CompetencyCategory =
  | 'technical'
  | 'tool'
  | 'certification'
  | 'methodology'
  | 'leadership'
  | 'collaboration'
  | 'cognitive'
  | 'execution'
  | 'adaptability'
  | 'written_communication'
  | 'verbal_communication'
  | 'language';

export const COMPETENCY_CATEGORY_ORDER: readonly CompetencyCategory[] = [
  'technical',
  'tool',
  'certification',
  'methodology',
  'leadership',
  'collaboration',
  'cognitive',
  'execution',
  'adaptability',
  'written_communication',
  'verbal_communication',
  'language',
];

export type CategorizedCompetencies = Record<CompetencyCategory, CompetencyItem[]>;

export interface CompetencyCategoryMeta {
  key: CompetencyCategory;
  label: string;
  shortLabel: string;
  icon: string;
  /** Relative heuristic scoring weight when category requirements exist in a job */
  weight: number;
  description: string;
}

export const COMPETENCY_CATEGORY_META: Record<CompetencyCategory, CompetencyCategoryMeta> = {
  technical: {
    key: 'technical',
    label: 'Technical & Domain Hard Skills',
    shortLabel: 'Technical',
    icon: '⚙️',
    weight: 0.30,
    description: 'Programming languages, engineering disciplines, clinical/financial/trade hard skills, and multi-world tactical/arcane arts.',
  },
  tool: {
    key: 'tool',
    label: 'Tools, Frameworks & Platforms',
    shortLabel: 'Tools',
    icon: '🧰',
    weight: 0.20,
    description: 'Libraries, cloud providers, databases, game engines, CAD/creative suites, CRM/ERP systems, and lab/field equipment.',
  },
  certification: {
    key: 'certification',
    label: 'Certifications, Licenses & Clearances',
    shortLabel: 'Certifications',
    icon: '🏅',
    weight: 0.10,
    description: 'Accredited industry certifications, statutory practitioner licenses, and safety/security credentials.',
  },
  methodology: {
    key: 'methodology',
    label: 'Architecture, Methodologies & Experience',
    shortLabel: 'Methodologies',
    icon: '🏗️',
    weight: 0.12,
    description: 'System architecture patterns, delivery workflows, regulatory compliance frameworks, and operational scale domains.',
  },
  leadership: {
    key: 'leadership',
    label: 'Leadership & People Development',
    shortLabel: 'Leadership',
    icon: '👑',
    weight: 0.03,
    description: 'Team direction, people management, coaching, delegation, and organizational alignment.',
  },
  collaboration: {
    key: 'collaboration',
    label: 'Collaboration, Teamwork & EQ',
    shortLabel: 'Collaboration',
    icon: '🤝',
    weight: 0.03,
    description: 'Cross-functional teamwork, stakeholder management, conflict resolution, and emotional intelligence.',
  },
  cognitive: {
    key: 'cognitive',
    label: 'Analytical, Cognitive & Strategic Thinking',
    shortLabel: 'Cognitive',
    icon: '🧠',
    weight: 0.04,
    description: 'Critical thinking, complex problem solving, systems thinking, and data-driven decision making.',
  },
  execution: {
    key: 'execution',
    label: 'Execution, Ownership & Work Ethic',
    shortLabel: 'Execution',
    icon: '🚀',
    weight: 0.03,
    description: 'Extreme ownership, autonomy, time management, prioritization, and bias for action.',
  },
  adaptability: {
    key: 'adaptability',
    label: 'Adaptability, Composure & Growth',
    shortLabel: 'Adaptability',
    icon: '🌱',
    weight: 0.02,
    description: 'Navigating ambiguity, composure under pressure, continuous learning, and creativity.',
  },
  written_communication: {
    key: 'written_communication',
    label: 'Written Communication & Documentation',
    shortLabel: 'Written',
    icon: '✍️',
    weight: 0.02,
    description: 'Technical writing, copywriting, documentation, and clear written articulation.',
  },
  verbal_communication: {
    key: 'verbal_communication',
    label: 'Verbal Communication & Presentation',
    shortLabel: 'Verbal',
    icon: '🗣️',
    weight: 0.02,
    description: 'Public speaking, executive presentation, storytelling, active listening, and persuasion.',
  },
  language: {
    key: 'language',
    label: 'Spoken & Sign Languages',
    shortLabel: 'Languages',
    icon: '🌐',
    weight: 0.09,
    description: 'Human spoken, written, and sign languages plus multilingual fluency.',
  },
};

export interface CompetencyDefinition {
  label: string;
  category: CompetencyCategory;
  domain: string;
  patterns: RegExp[];
}

function symRx(escapedPattern: string, flags = 'i'): RegExp {
  return new RegExp(`(?:^|[^A-Za-z0-9_])(?:${escapedPattern})(?=$|[^A-Za-z0-9_])`, flags);
}

export const DYNAMIC_DOMAIN_STOP_PHRASES: ReadonlySet<string> = new Set([
  'Full-Time', 'Part-Time', 'On-Site', 'Work From Home', 'Organization Type',
  'Listed Via', 'No Description', 'Unknown Location', 'Equal Opportunity',
  'Equal Opportunity Employer', 'United States', 'United Kingdom', 'Kuala Lumpur',
  'New York', 'San Francisco', 'Years Experience', 'Months Experience',
  'Minimum Qualifications', 'Preferred Qualifications', 'Bonus Qualifications',
  'Canon Entry Requirements', 'Entry Requirements', 'Mandatory Requirements',
  'Key Responsibilities', 'Job Description', 'About Us', 'About The Role',
  'What You Will Do', 'Who You Are', 'Competitive Salary', 'Health Insurance',
  'Paid Time Off', 'Dental Vision', 'Background Check', 'Criminal Record',
]);

const PREFERRED_HEADER_RX = /^(?:\s*[-*•#]*\s*)(?:preferred|bonus|nice[- ]to[- ]have|optional|desired)\s+(?:qualifications|requirements|skills|competencies|traits)\b/i;
const REQUIRED_HEADER_RX = /^(?:\s*[-*•#]*\s*)(?:canon\s+entry|entry|mandatory|minimum|core|required)\s+(?:qualifications|requirements|skills|competencies)\b/i;
const REQUIRED_CONTEXT_RX = /\b(?:must(?:\s+have)?|required|mandatory|essential|prerequisite|minimum\s+qualif|non[- ]negotiable|core\s+requirement|strictly)\b/i;
const PREFERRED_CONTEXT_RX = /\b(?:preferred|bonus|is\s+a\s+plus|a\s+big\s+plus|nice[- ]to[- ]have|advantage(?:ous)?|beneficial|optional|desired|familiarity\s+with|good\s+to\s+have|ideally)\b/i;

/**
 * Resolves whether a matched skill is `required` or `preferred` by checking:
 * 1. The current paragraph's section header (e.g., `Preferred Qualifications:` vs `Canon Entry Requirements:`)
 * 2. The local clause/sentence around the match within the same paragraph (never bleeding across `\n` boundaries)
 */
function getRequirementLevel(text: string, matchIndex: number): RequirementLevel {
  const prevNewline = text.lastIndexOf('\n', matchIndex);
  const nextNewline = text.indexOf('\n', matchIndex);
  const paraStart = prevNewline === -1 ? 0 : prevNewline + 1;
  const paraEnd = nextNewline === -1 ? text.length : nextNewline;
  const paragraph = text.slice(paraStart, paraEnd);

  if (PREFERRED_HEADER_RX.test(paragraph)) return 'preferred';

  const relIdx = matchIndex - paraStart;
  const localClause = paragraph.slice(
    Math.max(0, relIdx - 110),
    Math.min(paragraph.length, relIdx + 110),
  );

  if (PREFERRED_CONTEXT_RX.test(localClause)) return 'preferred';
  if (REQUIRED_HEADER_RX.test(paragraph) || REQUIRED_CONTEXT_RX.test(localClause)) return 'required';
  return 'required';
}

export const COMPETENCY_TAXONOMY: readonly CompetencyDefinition[] = [
  // ═══════════════════════════════════════════════════════════════════════════
  // 1. TECHNICAL & DOMAIN HARD SKILLS (category: 'technical')
  // ═══════════════════════════════════════════════════════════════════════════
  { label: 'TypeScript', category: 'technical', domain: 'Programming Languages', patterns: [/\btypescript\b/i, symRx('ts(?=\\s*(?:\\/|\\+|,|and|or)\\s*(?:js|javascript|react|node|next))')] },
  { label: 'JavaScript', category: 'technical', domain: 'Programming Languages', patterns: [/\bjavascript\b/i, /\becmascript\b/i, /\bes6\+?\b/i, /\bes20\d{2}\b/i, symRx('js(?=\\s*(?:\\/|\\+|,|and|or)\\s*(?:ts|typescript|html|css|node|react))')] },
  { label: 'Python', category: 'technical', domain: 'Programming Languages', patterns: [/\bpython\s*3?\b/i, /\bcpython\b/i, /\bpypy\b/i] },
  { label: 'Rust', category: 'technical', domain: 'Programming Languages', patterns: [/\brustlang\b/i, /\brust\b(?!\s+(?:belt|oleum|fungus|prevention))/i] },
  { label: 'Go (Golang)', category: 'technical', domain: 'Programming Languages', patterns: [/\bgolang\b/i, /\bgo\s+(?:programming|language|routines|goroutines|modules|backend|microservices|services|sdk)\b/i] },
  { label: 'C', category: 'technical', domain: 'Programming Languages', patterns: [/\bansi\s+c\b/i, /\bc99\b/i, /\bc11\b/i, /\bc17\b/i, symRx('c(?=\\s*\\/\\s*c\\+\\+)'), /\bc\s+(?:programming|language|compiler)\b/i] },
  { label: 'C++', category: 'technical', domain: 'Programming Languages', patterns: [symRx('c\\+\\+(?:11|14|17|20|23)?'), /\bcpp\b/i] },
  { label: 'C#', category: 'technical', domain: 'Programming Languages', patterns: [symRx('c#'), /\bcsharp\b/i] },
  { label: 'F#', category: 'technical', domain: 'Programming Languages', patterns: [symRx('f#'), /\bfsharp\b/i] },
  { label: 'Java', category: 'technical', domain: 'Programming Languages', patterns: [/\bjava\b(?!\s*script)/i, /\bjvm\b/i, /\bjdk\b/i] },
  { label: 'Kotlin', category: 'technical', domain: 'Programming Languages', patterns: [/\bkotlin\b/i] },
  { label: 'Swift', category: 'technical', domain: 'Programming Languages', patterns: [/\bswift\s*(?:5|6|programming|language|concurrency)?\b(?!\s*(?:code|bic|transfer|payment))/i] },
  { label: 'Objective-C', category: 'technical', domain: 'Programming Languages', patterns: [/\bobjective[- ]c\b/i, /\bobj[- ]?c\b/i] },
  { label: 'Dart', category: 'technical', domain: 'Programming Languages', patterns: [/\bdart\b(?=\s*(?:\/|and|or|,|\s)*(?:flutter|sdk|programming|language|vm))/i, /\bdartlang\b/i] },
  { label: 'PHP', category: 'technical', domain: 'Programming Languages', patterns: [/\bphp\s*[78]?\b/i] },
  { label: 'Ruby', category: 'technical', domain: 'Programming Languages', patterns: [/\bruby\b/i] },
  { label: 'Scala', category: 'technical', domain: 'Programming Languages', patterns: [/\bscala\b/i] },
  { label: 'Elixir', category: 'technical', domain: 'Programming Languages', patterns: [/\belixir\b/i, /\berlang\b/i, /\bbeam\s+vm\b/i] },
  { label: 'Clojure', category: 'technical', domain: 'Programming Languages', patterns: [/\bclojure(?:script)?\b/i] },
  { label: 'Haskell', category: 'technical', domain: 'Programming Languages', patterns: [/\bhaskell\b/i, /\bocaml\b/i] },
  { label: 'Lua', category: 'technical', domain: 'Programming Languages', patterns: [/\blua\b/i, /\bluajit\b/i] },
  { label: 'Luau', category: 'technical', domain: 'Programming Languages', patterns: [/\bluau\b/i] },
  { label: 'R (Statistical)', category: 'technical', domain: 'Programming Languages', patterns: [/\brstudio\b/i, /\bcran\b/i, /\br\s+(?:programming|language|shiny|packages|statistical)\b/i] },
  { label: 'MATLAB', category: 'technical', domain: 'Programming Languages', patterns: [/\bmatlab\b/i, /\bsimulink\b/i] },
  { label: 'Julia', category: 'technical', domain: 'Programming Languages', patterns: [/\bjulia\s+(?:language|programming|computing)\b/i, /\bjulialang\b/i] },
  { label: 'Perl', category: 'technical', domain: 'Programming Languages', patterns: [/\bperl\b/i] },
  { label: 'Zig', category: 'technical', domain: 'Programming Languages', patterns: [/\bziglang\b/i, /\bzig\s+(?:programming|language|compiler)\b/i] },
  { label: 'Assembly (x86 / ARM)', category: 'technical', domain: 'Programming Languages', patterns: [/\bassembly\s+language\b/i, /\bx86(?:[-_]64)?\s+assembly\b/i, /\barm64\b/i, /\baarch64\b/i, /\bnasm\b/i, /\bmasm\b/i, /\brisc[- ]?v\b/i] },
  { label: 'Solidity / Smart Contracts', category: 'technical', domain: 'Programming Languages', patterns: [/\bsolidity\b/i, /\bsmart\s+contract(?:s)?\b/i, /\bevm\b/i, /\bvyper\b/i] },
  { label: 'VHDL / Verilog', category: 'technical', domain: 'Programming Languages', patterns: [/\bvhdl\b/i, /\bsystemverilog\b/i, /\bverilog\b/i, /\brtl\s+design\b/i] },
  { label: 'SQL', category: 'technical', domain: 'Programming Languages', patterns: [/\bsql\b/i, /\bt-sql\b/i, /\bpl\/sql\b/i] },
  { label: 'Bash / Shell Scripting', category: 'technical', domain: 'Programming Languages', patterns: [/\bbash\b/i, /\bshell\s+script(?:ing|s)?\b/i, /\bzsh\b/i, /\bposix\s+shell\b/i] },
  { label: 'PowerShell', category: 'technical', domain: 'Programming Languages', patterns: [/\bpowershell\b/i, /\bpwsh\b/i] },
  { label: 'HTML5', category: 'technical', domain: 'Web & UI Engineering', patterns: [/\bhtml5?\b/i, /\bsemantic\s+html\b/i] },
  { label: 'CSS3', category: 'technical', domain: 'Web & UI Engineering', patterns: [/\bcss3?\b/i] },
  { label: 'WebAssembly (Wasm)', category: 'technical', domain: 'Web & UI Engineering', patterns: [/\bwebassembly\b/i, /\bwasm\b/i, /\bemscripten\b/i] },
  { label: 'Web Accessibility (WCAG / ARIA)', category: 'technical', domain: 'Web & UI Engineering', patterns: [/\bwcag\b/i, /\ba11y\b/i, /\bwai[- ]aria\b/i, /\bweb\s+accessibility\b/i] },
  { label: 'Responsive & Cross-Browser UI', category: 'technical', domain: 'Web & UI Engineering', patterns: [/\bresponsive\s+(?:web\s+)?design\b/i, /\bcross[- ]browser\b/i, /\bmobile[- ]first\b/i] },
  { label: 'Progressive Web Apps (PWA)', category: 'technical', domain: 'Web & UI Engineering', patterns: [/\bpwa(?:s)?\b/i, /\bprogressive\s+web\s+app/i, /\bservice\s+worker(?:s)?\b/i] },
  { label: 'RESTful API Design', category: 'technical', domain: 'Backend & Systems', patterns: [/\brest(?:ful)?\s+api(?:s)?\b/i, /\bopenapi\b/i, /\bswagger\b/i] },
  { label: 'GraphQL', category: 'technical', domain: 'Backend & Systems', patterns: [/\bgraphql\b/i, /\bapollo\s+(?:server|client|federation)\b/i] },
  { label: 'gRPC', category: 'technical', domain: 'Backend & Systems', patterns: [/\bgrpc\b/i] },
  { label: 'Protocol Buffers', category: 'technical', domain: 'Backend & Systems', patterns: [/\bprotobuf(?:s)?\b/i, /\bprotocol\s+buffers\b/i] },
  { label: 'WebSockets', category: 'technical', domain: 'Backend & Systems', patterns: [/\bwebsocket(?:s)?\b/i, /\bsocket\.io\b/i] },
  { label: 'Server-Sent Events (SSE)', category: 'technical', domain: 'Backend & Systems', patterns: [/\bserver[- ]sent\s+events\b/i, /\bsse\b/i] },
  { label: 'WebRTC', category: 'technical', domain: 'Backend & Systems', patterns: [/\bwebrtc\b/i, /\brtsp\b/i, /\brtmp\b/i, /\bhls\s+streaming\b/i] },
  { label: 'TCP/IP & UDP', category: 'technical', domain: 'Backend & Systems', patterns: [symRx('tcp\\/ip'), /\budp\b/i] },
  { label: 'HTTP/3 & QUIC', category: 'technical', domain: 'Backend & Systems', patterns: [symRx('http\\/[23]'), /\bquic\b/i] },
  { label: 'BGP & DNS', category: 'technical', domain: 'Backend & Systems', patterns: [/\bbgp\b/i, /\bdns\b/i] },
  { label: 'Concurrency & Multithreading', category: 'technical', domain: 'Backend & Systems', patterns: [/\bmultithread(?:ing|ed)\b/i, /\bconcurrency\b/i, /\bparallel\s+computing\b/i, /\basync(?:hronous)?\s+i\/o\b/i, /\block[- ]free\b/i] },
  { label: 'Compilers & ASTs', category: 'technical', domain: 'Backend & Systems', patterns: [/\bcompiler(?:s)?\b/i, /\bllvm\b/i, /\babstract\s+syntax\s+tree/i] },
  { label: 'Lexers & Parsers', category: 'technical', domain: 'Backend & Systems', patterns: [/\blexer\b/i, /\bparser(?:s)?\b/i, /\btranspiler\b/i] },
  { label: 'OS Kernel Internals', category: 'technical', domain: 'Backend & Systems', patterns: [/\bkernel\s+(?:development|internals|modules)\b/i, /\bdevice\s+driver(?:s)?\b/i, /\bmemory\s+management\b/i, /\bposix\b/i] },
  { label: 'eBPF', category: 'technical', domain: 'Backend & Systems', patterns: [/\bebpf\b/i] },
  { label: 'Machine Learning', category: 'technical', domain: 'Artificial Intelligence', patterns: [/\bmachine\s+learning\b/i, symRx('ml(?=\\s+(?:engineer|models?|pipelines?|systems?|ops|algorithms?|research))')] },
  { label: 'Deep Learning', category: 'technical', domain: 'Artificial Intelligence', patterns: [/\bdeep\s+learning\b/i] },
  { label: 'Neural Networks', category: 'technical', domain: 'Artificial Intelligence', patterns: [/\bneural\s+network(?:s)?\b/i] },
  { label: 'Transformer Architecture', category: 'technical', domain: 'Artificial Intelligence', patterns: [/\btransformer(?:s)?\s+(?:architecture|models?)\b/i] },
  { label: 'CNNs', category: 'technical', domain: 'Artificial Intelligence', patterns: [/\bcnn(?:s)?\b/i] },
  { label: 'RNNs', category: 'technical', domain: 'Artificial Intelligence', patterns: [/\brnn(?:s)?\b/i] },
  { label: 'Diffusion Models', category: 'technical', domain: 'Artificial Intelligence', patterns: [/\bdiffusion\s+model(?:s)?\b/i] },
  { label: 'Language Models', category: 'technical', domain: 'Artificial Intelligence', patterns: [/\blm(?:s)?\b/i, /\bllm(?:s)?\b/i, /\blanguage\s+model(?:s)?\b/i] },
  { label: 'Generative AI (GenAI)', category: 'technical', domain: 'Artificial Intelligence', patterns: [/\bgenerative\s+ai\b/i, /\bgenai\b/i, /\bfoundation\s+model(?:s)?\b/i] },
  { label: 'Vision Language Models', category: 'technical', domain: 'Artificial Intelligence', patterns: [/\bvlm(?:s)?\b/i, /\bvision\s+language\s+model(?:s)?\b/i] },
  { label: 'Multimodal AI', category: 'technical', domain: 'Artificial Intelligence', patterns: [/\bmultimodal\s+(?:ai|models?|llm|lm)\b/i] },
  { label: 'Prompt Engineering', category: 'technical', domain: 'Artificial Intelligence', patterns: [/\bprompt\s+engineering\b/i] },
  { label: 'Context Engineering', category: 'technical', domain: 'Artificial Intelligence', patterns: [/\bcontext\s+engineering\b/i] },
  { label: 'Few-Shot & Chain-of-Thought', category: 'technical', domain: 'Artificial Intelligence', patterns: [/\bfew[- ]shot\b/i, /\bchain[- ]of[- ]thought\b/i] },
  { label: 'Structured Output', category: 'technical', domain: 'Artificial Intelligence', patterns: [/\bstructured\s+output(?:s)?\b/i] },
  { label: 'RAG (Retrieval-Augmented Generation)', category: 'technical', domain: 'Artificial Intelligence', patterns: [/\bretrieval[- ]augmented\s+generation\b/i, /\brag\s+(?:pipeline|architecture|system|evaluation)s?\b/i] },
  { label: 'Vector Search & Embeddings', category: 'technical', domain: 'Artificial Intelligence', patterns: [/\bvector\s+search\b/i, /\bsemantic\s+search\b/i, /\bhybrid\s+search\b/i, /\bembeddings?\b/i] },
  { label: 'Multi-Agent Systems', category: 'technical', domain: 'Artificial Intelligence', patterns: [/\bmulti[- ]agent\b/i, /\bagentic\s+(?:ai|workflow|system|orchestration)s?\b/i, /\bautonomous\s+agent(?:s)?\b/i] },
  { label: 'Tool Calling & Function Calling', category: 'technical', domain: 'Artificial Intelligence', patterns: [/\btool[- ]calling\b/i, /\bfunction[- ]calling\b/i] },
  { label: 'Model Context Protocol (MCP)', category: 'technical', domain: 'Artificial Intelligence', patterns: [/\bmcp\s+(?:server|protocol)\b/i, /\bmodel\s+context\s+protocol\b/i] },
  { label: 'Model Fine-Tuning (LoRA / QLoRA)', category: 'technical', domain: 'Artificial Intelligence', patterns: [/\bfine[- ]tun(?:ing|ed)\b/i, /\bqlora\b/i, /\blora\b/i, /\bpeft\b/i, /\bmodel\s+distillation\b/i] },
  { label: 'Supervised Fine-Tuning (SFT)', category: 'technical', domain: 'Artificial Intelligence', patterns: [/\bsupervised\s+fine[- ]tuning\b/i, /\bsft\b/i] },
  { label: 'RLHF & DPO', category: 'technical', domain: 'Artificial Intelligence', patterns: [/\breinforcement\s+learning\b/i, /\brlhf\b/i, /\brlaif\b/i, /\bdpo\b/i, /\bgrpo\b/i, /\bppo\b/i] },
  { label: 'Reward Modeling', category: 'technical', domain: 'Artificial Intelligence', patterns: [/\breward\s+model(?:ing|s)?\b/i] },
  { label: 'Model Quantization (GGUF / GPTQ / AWQ)', category: 'technical', domain: 'Artificial Intelligence', patterns: [/\bquantization\b/i, /\bgguf\b/i, /\bgptq\b/i, /\bawq\b/i] },
  { label: 'KV-Cache & Speculative Decoding', category: 'technical', domain: 'Artificial Intelligence', patterns: [/\bkv[- ]cache\b/i, /\bspeculative\s+decoding\b/i] },
  { label: 'Flash Attention', category: 'technical', domain: 'Artificial Intelligence', patterns: [/\bflash\s*attention\b/i] },
  { label: 'CUDA & Triton Kernels', category: 'technical', domain: 'Artificial Intelligence', patterns: [/\bcuda\b/i, /\btriton\s+kernels?\b/i] },
  { label: 'AI Evaluation & Red-Teaming', category: 'technical', domain: 'Artificial Intelligence', patterns: [/\bai\s+(?:safety|alignment|guardrails|evals|evaluation)\b/i, /\bllm\s+eval(?:uation|s)?\b/i, /\bred[- ]teaming\b/i, /\bhallucination\s+(?:mitigation|detection)\b/i] },
  { label: 'NLP & NLU', category: 'technical', domain: 'Artificial Intelligence', patterns: [/\bnlp\b/i, /\bnatural\s+language\s+(?:processing|understanding)\b/i, /\bnlu\b/i] },
  { label: 'Named Entity Recognition (NER)', category: 'technical', domain: 'Artificial Intelligence', patterns: [/\bnamed\s+entity\s+recognition\b/i] },
  { label: 'Sentiment Analysis', category: 'technical', domain: 'Artificial Intelligence', patterns: [/\bsentiment\s+analysis\b/i] },
  { label: 'Tokenization', category: 'technical', domain: 'Artificial Intelligence', patterns: [/\btokenization\b/i] },
  { label: 'Computer Vision', category: 'technical', domain: 'Artificial Intelligence', patterns: [/\bcomputer\s+vision\b/i] },
  { label: 'Image Processing & Segmentation', category: 'technical', domain: 'Artificial Intelligence', patterns: [/\bimage\s+(?:processing|segmentation|classification)\b/i] },
  { label: 'Object Detection', category: 'technical', domain: 'Artificial Intelligence', patterns: [/\bobject\s+detection\b/i] },
  { label: 'OCR', category: 'technical', domain: 'Artificial Intelligence', patterns: [/\bocr\b/i] },
  { label: '3D Reconstruction & NeRF', category: 'technical', domain: 'Artificial Intelligence', patterns: [/\b3d\s+reconstruction\b/i, /\bnerf\b/i] },
  { label: 'Gaussian Splatting', category: 'technical', domain: 'Artificial Intelligence', patterns: [/\bgaussian\s+splatting\b/i] },
  { label: 'Text-to-Speech (TTS)', category: 'technical', domain: 'Artificial Intelligence', patterns: [/\btext[- ]to[- ]speech\b/i, /\btts\b/i] },
  { label: 'Speech-to-Text (ASR)', category: 'technical', domain: 'Artificial Intelligence', patterns: [/\bspeech[- ]to[- ]text\b/i, /\basr\b/i, /\bspeech\s+recognition\b/i] },
  { label: 'Voice Cloning', category: 'technical', domain: 'Artificial Intelligence', patterns: [/\bvoice\s+cloning\b/i] },
  { label: 'Audio DSP', category: 'technical', domain: 'Artificial Intelligence', patterns: [/\baudio\s+(?:processing|dsp|synthesis)\b/i] },
  { label: 'Voice Activity Detection (VAD)', category: 'technical', domain: 'Artificial Intelligence', patterns: [/\bvad\b/i] },
  { label: 'Data Science', category: 'technical', domain: 'Data & Analytics', patterns: [/\bdata\s+science\b/i] },
  { label: 'Statistical Modeling', category: 'technical', domain: 'Data & Analytics', patterns: [/\bstatistical\s+(?:modeling|analysis|inference)\b/i] },
  { label: 'Bayesian Inference', category: 'technical', domain: 'Data & Analytics', patterns: [/\bbayesian\b/i] },
  { label: 'Time-Series Forecasting', category: 'technical', domain: 'Data & Analytics', patterns: [/\btime[- ]series\s+(?:forecasting|analysis)\b/i] },
  { label: 'Causal Inference', category: 'technical', domain: 'Data & Analytics', patterns: [/\bcausal\s+inference\b/i] },
  { label: 'A/B Testing', category: 'technical', domain: 'Data & Analytics', patterns: [symRx('a\\/b\\s+test(?:ing|s)?')] },
  { label: 'Multivariate Testing', category: 'technical', domain: 'Data & Analytics', patterns: [/\bmultivariate\s+testing\b/i, /\bexperimentation\s+platform/i] },
  { label: 'Recommender Systems', category: 'technical', domain: 'Artificial Intelligence', patterns: [/\brecommender\s+system(?:s)?\b/i, /\brecommendation\s+engine(?:s)?\b/i] },
  { label: 'Collaborative Filtering', category: 'technical', domain: 'Artificial Intelligence', patterns: [/\bcollaborative\s+filtering\b/i] },
  { label: 'Learning to Rank', category: 'technical', domain: 'Artificial Intelligence', patterns: [/\blearning[- ]to[- ]rank\b/i] },
  { label: 'Operations Research', category: 'technical', domain: 'Data & Analytics', patterns: [/\boperations\s+research\b/i] },
  { label: 'Linear Programming', category: 'technical', domain: 'Data & Analytics', patterns: [/\blinear\s+programming\b/i, /\bcombinatorial\s+optimization\b/i, /\bmixed[- ]integer\b/i, /\bconstraint\s+programming\b/i] },
  { label: 'ETL / ELT Pipelines', category: 'technical', domain: 'Data & Analytics', patterns: [/\betl\b/i, /\belt\b/i, /\bdata\s+pipeline(?:s)?\b/i, /\bdata\s+ingestion\b/i] },
  { label: 'Change Data Capture (CDC)', category: 'technical', domain: 'Data & Analytics', patterns: [/\bchange\s+data\s+capture\b/i] },
  { label: 'Data Warehousing', category: 'technical', domain: 'Data & Analytics', patterns: [/\bdata\s+warehous(?:e|ing)\b/i] },
  { label: 'Data Lakehouse', category: 'technical', domain: 'Data & Analytics', patterns: [/\bdata\s+lake(?:house)?\b/i] },
  { label: 'Dimensional Modeling', category: 'technical', domain: 'Data & Analytics', patterns: [/\bdimensional\s+modeling\b/i, /\bstar\s+schema\b/i] },
  { label: 'Data Governance', category: 'technical', domain: 'Data & Analytics', patterns: [/\bdata\s+governance\b/i] },
  { label: 'Gameplay Programming', category: 'technical', domain: 'Game Dev & Simulation', patterns: [/\bgameplay\s+(?:programming|engineer|systems?)\b/i] },
  { label: 'Combat Systems Design', category: 'technical', domain: 'Game Dev & Simulation', patterns: [/\bcombat\s+(?:design|systems?|deployments?)\b/i, /\bgame\s+mechanics\b/i, /\bcharacter\s+controller(?:s)?\b/i] },
  { label: 'Shader Programming (HLSL / GLSL / WGSL)', category: 'technical', domain: 'Game Dev & Simulation', patterns: [/\bshader(?:s)?\b/i, /\bhlsl\b/i, /\bglsl\b/i, /\bwgsl\b/i] },
  { label: 'Vulkan', category: 'technical', domain: 'Game Dev & Simulation', patterns: [/\bvulkan\b/i] },
  { label: 'DirectX', category: 'technical', domain: 'Game Dev & Simulation', patterns: [/\bdirectx\s*(?:11|12)?\b/i] },
  { label: 'OpenGL', category: 'technical', domain: 'Game Dev & Simulation', patterns: [/\bopengl\b/i] },
  { label: 'Metal API', category: 'technical', domain: 'Game Dev & Simulation', patterns: [/\bmetal\s+api\b/i] },
  { label: 'Ray Tracing', category: 'technical', domain: 'Game Dev & Simulation', patterns: [/\bray\s*tracing\b/i] },
  { label: 'PBR (Physically Based Rendering)', category: 'technical', domain: 'Game Dev & Simulation', patterns: [/\bpbr\b/i] },
  { label: 'Physics Engines', category: 'technical', domain: 'Game Dev & Simulation', patterns: [/\bphysics\s+(?:engine|simulation|programming)\b/i, /\brigid\s*body\b/i] },
  { label: 'Inverse Kinematics', category: 'technical', domain: 'Game Dev & Simulation', patterns: [/\binverse\s+kinematics\b/i] },
  { label: 'Raycasting', category: 'technical', domain: 'Game Dev & Simulation', patterns: [/\braycasting\b/i] },
  { label: 'Collision Detection', category: 'technical', domain: 'Game Dev & Simulation', patterns: [/\bcollision\s+detection\b/i] },
  { label: 'Multiplayer Netcode', category: 'technical', domain: 'Game Dev & Simulation', patterns: [/\bnetcode\b/i] },
  { label: 'State Replication', category: 'technical', domain: 'Game Dev & Simulation', patterns: [/\bstate\s+replication\b/i] },
  { label: 'Lag Compensation', category: 'technical', domain: 'Game Dev & Simulation', patterns: [/\blag\s+compensation\b/i] },
  { label: 'Client-Side Prediction', category: 'technical', domain: 'Game Dev & Simulation', patterns: [/\bclient[- ]side\s+prediction\b/i] },
  { label: 'Rollback Netcode', category: 'technical', domain: 'Game Dev & Simulation', patterns: [/\brollback\s+netcode\b/i] },
  { label: 'Behavior Trees', category: 'technical', domain: 'Game Dev & Simulation', patterns: [/\bbehavior\s+tree(?:s)?\b/i] },
  { label: 'NavMesh & Pathfinding', category: 'technical', domain: 'Game Dev & Simulation', patterns: [/\bnavmesh\b/i, /\bpathfinding\b/i] },
  { label: 'A* Pathfinding', category: 'technical', domain: 'Game Dev & Simulation', patterns: [symRx('a\\*\\s+pathfinding')] },
  { label: 'GOAP & Utility AI', category: 'technical', domain: 'Game Dev & Simulation', patterns: [/\bgoap\b/i, /\butility\s+ai\b/i, /\bnpc\s+ai\b/i] },
  { label: 'Entity Component System (ECS)', category: 'technical', domain: 'Game Dev & Simulation', patterns: [/\bentity\s+component\s+system\b/i] },
  { label: 'Data-Oriented Design', category: 'technical', domain: 'Game Dev & Simulation', patterns: [/\bdata[- ]oriented\s+design\b/i, /\bdots\b/i] },
  { label: 'Procedural Generation', category: 'technical', domain: 'Game Dev & Simulation', patterns: [/\bprocedural\s+generation\b/i, /\bprocgen\b/i] },
  { label: 'Voxel Engines', category: 'technical', domain: 'Game Dev & Simulation', patterns: [/\bvoxel\b/i] },
  { label: 'Level Design', category: 'technical', domain: 'Game Dev & Simulation', patterns: [/\blevel\s+design\b/i, /\bworld\s*building\b/i] },
  { label: 'LiveOps', category: 'technical', domain: 'Game Dev & Simulation', patterns: [/\bliveops\b/i] },
  { label: 'Game Economy & Balancing', category: 'technical', domain: 'Game Dev & Simulation', patterns: [/\bgame\s+economy\b/i, /\bmonetization\s+design\b/i] },
  { label: 'Gacha Design', category: 'technical', domain: 'Game Dev & Simulation', patterns: [/\bgacha\s+(?:design|economy)\b/i] },
  { label: 'Player Retention', category: 'technical', domain: 'Game Dev & Simulation', patterns: [/\bprogression\s+systems?\b/i, /\bplayer\s+retention\b/i] },
  { label: 'Virtual Reality (VR)', category: 'technical', domain: 'Game Dev & Simulation', patterns: [/\bvirtual\s+reality\b/i] },
  { label: 'Augmented Reality (AR)', category: 'technical', domain: 'Game Dev & Simulation', patterns: [/\baugmented\s+reality\b/i] },
  { label: 'Spatial Computing', category: 'technical', domain: 'Game Dev & Simulation', patterns: [/\bmixed\s+reality\b/i, /\bspatial\s+computing\b/i, /\bopenxr\b/i, /\bwebxr\b/i] },
  { label: 'AppSec & OWASP', category: 'technical', domain: 'Cybersecurity', patterns: [/\bappsec\b/i, /\bapplication\s+security\b/i, /\bowasp\b/i] },
  { label: 'Cloud Security', category: 'technical', domain: 'Cybersecurity', patterns: [/\bcloud\s+security\b/i] },
  { label: 'SAST & DAST', category: 'technical', domain: 'Cybersecurity', patterns: [/\bsast\b/i, /\bdast\b/i] },
  { label: 'Threat Modeling', category: 'technical', domain: 'Cybersecurity', patterns: [/\bthreat\s+modeling\b/i] },
  { label: 'Penetration Testing', category: 'technical', domain: 'Cybersecurity', patterns: [/\bpenetration\s+test(?:ing|er)\b/i, /\bpentest(?:ing)?\b/i] },
  { label: 'Exploit Development', category: 'technical', domain: 'Cybersecurity', patterns: [/\boffensive\s+security\b/i, /\bexploit\s+development\b/i, /\bvulnerability\s+(?:assessment|research)\b/i] },
  { label: 'Incident Response', category: 'technical', domain: 'Cybersecurity', patterns: [/\bincident\s+response\b/i] },
  { label: 'Threat Hunting', category: 'technical', domain: 'Cybersecurity', patterns: [/\bthreat\s+(?:hunting|intelligence)\b/i] },
  { label: 'Malware Analysis', category: 'technical', domain: 'Cybersecurity', patterns: [/\bmalware\s+analysis\b/i, /\bsoc\s+analyst\b/i] },
  { label: 'Digital Forensics (DFIR)', category: 'technical', domain: 'Cybersecurity', patterns: [/\bdigital\s+forensics\b/i, /\bdfir\b/i] },
  { label: 'Zero Trust Architecture', category: 'technical', domain: 'Cybersecurity', patterns: [/\bzero\s+trust\b/i] },
  { label: 'OAuth2 & OIDC', category: 'technical', domain: 'Cybersecurity', patterns: [/\boauth\s*2?(?:\.0)?\b/i, /\bopenid\s+connect\b/i, /\boidc\b/i] },
  { label: 'SAML', category: 'technical', domain: 'Cybersecurity', patterns: [/\bsaml\b/i] },
  { label: 'RBAC & ABAC', category: 'technical', domain: 'Cybersecurity', patterns: [/\bidentity\s+and\s+access\s+management\b/i, /\brbac\b/i, /\babac\b/i] },
  { label: 'Passkeys & WebAuthn', category: 'technical', domain: 'Cybersecurity', patterns: [/\bpasskeys?\b/i, /\bwebauthn\b/i] },
  { label: 'Cryptography', category: 'technical', domain: 'Cybersecurity', patterns: [/\bcryptograph(?:y|ic)\b/i] },
  { label: 'PKI & TLS / mTLS', category: 'technical', domain: 'Cybersecurity', patterns: [/\bpki\b/i, /\btls\b/i, /\bmtls\b/i] },
  { label: 'Zero-Knowledge Proofs (ZK-SNARKs)', category: 'technical', domain: 'Cybersecurity', patterns: [/\bzero[- ]knowledge\s+proof(?:s)?\b/i, /\bzk[- ]?snarks?\b/i] },
  { label: 'Homomorphic Encryption', category: 'technical', domain: 'Cybersecurity', patterns: [/\bhomomorphic\s+encryption\b/i] },
  { label: 'Reverse Engineering', category: 'technical', domain: 'Cybersecurity', patterns: [/\breverse\s+engineering\b/i] },
  { label: 'Binary Analysis', category: 'technical', domain: 'Cybersecurity', patterns: [/\bbinary\s+analysis\b/i, /\bghidra\b/i, /\bida\s+pro\b/i] },
  { label: 'Anti-Cheat Development', category: 'technical', domain: 'Cybersecurity', patterns: [/\banti[- ]cheat\b/i] },
  { label: 'Embedded Systems & Firmware', category: 'technical', domain: 'Hardware & Robotics', patterns: [/\bembedded\s+(?:systems?|software|c|linux)\b/i, /\bfirmware\b/i] },
  { label: 'RTOS (FreeRTOS / Zephyr)', category: 'technical', domain: 'Hardware & Robotics', patterns: [/\brtos\b/i, /\bfreertos\b/i, /\bzephyr\b/i] },
  { label: 'SPI / I2C / UART', category: 'technical', domain: 'Hardware & Robotics', patterns: [/\bspi\b/i, /\bi2c\b/i, /\buart\b/i] },
  { label: 'CAN Bus', category: 'technical', domain: 'Hardware & Robotics', patterns: [/\bcan\s+bus\b/i] },
  { label: 'Robotics & Kinematics', category: 'technical', domain: 'Hardware & Robotics', patterns: [/\brobotics\b/i, /\bkinematics\b/i] },
  { label: 'SLAM', category: 'technical', domain: 'Hardware & Robotics', patterns: [/\bslam\b/i] },
  { label: 'Sensor Fusion', category: 'technical', domain: 'Hardware & Robotics', patterns: [/\bsensor\s+fusion\b/i] },
  { label: 'LiDAR', category: 'technical', domain: 'Hardware & Robotics', patterns: [/\blidar\b/i] },
  { label: 'Autonomous Navigation', category: 'technical', domain: 'Hardware & Robotics', patterns: [/\bautonomous\s+(?:vehicles?|navigation|drones?)\b/i, /\bmotion\s+planning\b/i] },
  { label: 'PID Control', category: 'technical', domain: 'Hardware & Robotics', patterns: [/\bcontrol\s+theory\b/i, /\bpid\s+control\b/i] },
  { label: 'FPGA & ASIC Design', category: 'technical', domain: 'Hardware & Robotics', patterns: [/\bfpga\b/i, /\basic\b/i, /\bvlsi\b/i] },
  { label: 'Vivado & Quartus', category: 'technical', domain: 'Hardware & Robotics', patterns: [/\bvivado\b/i, /\bquartus\b/i, /\bstatic\s+timing\s+analysis\b/i] },
  { label: 'PCB Design', category: 'technical', domain: 'Hardware & Robotics', patterns: [/\bpcb\s+(?:design|layout)\b/i, /\bschematic\s+capture\b/i] },
  { label: 'Analog / Digital Electronics', category: 'technical', domain: 'Hardware & Robotics', patterns: [/\banalog\s+circuit/i, /\bpower\s+electronics\b/i] },
  { label: 'RF Engineering', category: 'technical', domain: 'Hardware & Robotics', patterns: [/\brf\s+engineering\b/i] },
  { label: 'IoT & Edge Computing', category: 'technical', domain: 'Hardware & Robotics', patterns: [/\binternet\s+of\s+things\b/i, /\biot\b/i, /\bedge\s+computing\b/i] },
  { label: 'MQTT / LoRaWAN / Zigbee / BLE', category: 'technical', domain: 'Hardware & Robotics', patterns: [/\bmqtt\b/i, /\blorawan\b/i, /\bzigbee\b/i, /\bble\b/i] },
  { label: 'PLC Programming', category: 'technical', domain: 'Hardware & Robotics', patterns: [/\bplc\s+programming\b/i] },
  { label: 'SCADA & HMI', category: 'technical', domain: 'Hardware & Robotics', patterns: [/\bscada\b/i, /\bladder\s+logic\b/i, /\bsiemens\s+tia\b/i, /\ballen[- ]bradley\b/i, /\bmodbus\b/i] },
  { label: 'Finite Element Analysis (FEA)', category: 'technical', domain: 'Engineering & Trades', patterns: [/\bfinite\s+element\s+analysis\b/i, /\bfea\b/i] },
  { label: 'Computational Fluid Dynamics (CFD)', category: 'technical', domain: 'Engineering & Trades', patterns: [/\bcomputational\s+fluid\s+dynamics\b/i, /\bcfd\b/i] },
  { label: 'Thermodynamics', category: 'technical', domain: 'Engineering & Trades', patterns: [/\bthermodynamics\b/i] },
  { label: 'GD&T', category: 'technical', domain: 'Engineering & Trades', patterns: [/\bgd&t\b/i] },
  { label: 'Civil Engineering', category: 'technical', domain: 'Engineering & Trades', patterns: [/\bcivil\s+engineering\b/i, /\bstructural\s+engineering\b/i] },
  { label: 'BIM', category: 'technical', domain: 'Engineering & Trades', patterns: [/\bbim\b/i] },
  { label: 'Land Surveying', category: 'technical', domain: 'Engineering & Trades', patterns: [/\bgeotechnical\b/i, /\bland\s+surveying\b/i, /\bstormwater\b/i, /\bconstruction\s+estimating\b/i] },
  { label: 'Chemical Engineering', category: 'technical', domain: 'Engineering & Trades', patterns: [/\bchemical\s+engineering\b/i] },
  { label: 'Process Simulation', category: 'technical', domain: 'Engineering & Trades', patterns: [/\bprocess\s+(?:simulation|safety|engineering)\b/i, /\bhazop\b/i, /\baspen\s+plus\b/i, /\bmass\s+transfer\b/i] },
  { label: 'UI Design', category: 'technical', domain: 'Design & Creative', patterns: [/\bui\s+design\b/i] },
  { label: 'UX Design', category: 'technical', domain: 'Design & Creative', patterns: [symRx('ui\\/ux'), /\bux\s+design\b/i] },
  { label: 'Interaction Design', category: 'technical', domain: 'Design & Creative', patterns: [/\binteraction\s+design\b/i] },
  { label: 'Design Systems', category: 'technical', domain: 'Design & Creative', patterns: [/\bdesign\s+system(?:s)?\b/i] },
  { label: 'Wireframing & Prototyping', category: 'technical', domain: 'Design & Creative', patterns: [/\bwirefram(?:ing|es)\b/i, /\bprototyping\b/i] },
  { label: 'User Research', category: 'technical', domain: 'Design & Creative', patterns: [/\buser\s+research\b/i, /\bux\s+research\b/i] },
  { label: 'Usability Testing', category: 'technical', domain: 'Design & Creative', patterns: [/\busability\s+testing\b/i, /\buser\s+journey\b/i] },
  { label: 'Information Architecture', category: 'technical', domain: 'Design & Creative', patterns: [/\binformation\s+architecture\b/i] },
  { label: '3D Modeling', category: 'technical', domain: 'Design & Creative', patterns: [/\b3d\s+model(?:ing|ling)\b/i] },
  { label: 'Character Rigging', category: 'technical', domain: 'Design & Creative', patterns: [/\bcharacter\s+rigging\b/i] },
  { label: 'Skeletal Animation', category: 'technical', domain: 'Design & Creative', patterns: [/\bskeletal\s+animation\b/i] },
  { label: 'Motion Capture', category: 'technical', domain: 'Design & Creative', patterns: [/\bmotion\s+capture\b/i] },
  { label: 'VFX', category: 'technical', domain: 'Design & Creative', patterns: [/\buv\s+unwrapping\b/i, /\bretopology\b/i, /\bvfx\b/i] },
  { label: 'Graphic Design', category: 'technical', domain: 'Design & Creative', patterns: [/\bgraphic\s+design\b/i] },
  { label: 'Typography', category: 'technical', domain: 'Design & Creative', patterns: [/\btypography\b/i] },
  { label: 'Brand Identity', category: 'technical', domain: 'Design & Creative', patterns: [/\bbrand\s+identity\b/i, /\bconcept\s+art\b/i, /\bdigital\s+illustration\b/i] },
  { label: 'Video Editing', category: 'technical', domain: 'Design & Creative', patterns: [/\bvideo\s+(?:editing|production)\b/i] },
  { label: 'Motion Graphics', category: 'technical', domain: 'Design & Creative', patterns: [/\bmotion\s+graphics\b/i, /\bcolor\s+grading\b/i] },
  { label: 'Sound Design', category: 'technical', domain: 'Design & Creative', patterns: [/\bsound\s+design\b/i, /\baudio\s+mixing\b/i] },
  { label: 'Financial Modeling', category: 'technical', domain: 'Finance & Legal', patterns: [/\bfinancial\s+model(?:ing|ling)\b/i] },
  { label: 'DCF & Valuation', category: 'technical', domain: 'Finance & Legal', patterns: [/\bdcf\b/i, /\bdiscounted\s+cash\s+flow\b/i, /\bvaluation\b/i] },
  { label: 'LBO Modeling', category: 'technical', domain: 'Finance & Legal', patterns: [/\blbo\s+model/i] },
  { label: 'FP&A', category: 'technical', domain: 'Finance & Legal', patterns: [symRx('fp&a'), /\bfinancial\s+planning\s+and\s+analysis\b/i] },
  { label: 'Budgeting & Forecasting', category: 'technical', domain: 'Finance & Legal', patterns: [/\bbudgeting\b/i, /\bvariance\s+analysis\b/i, /\bcash\s+flow\s+forecasting\b/i] },
  { label: 'GAAP & IFRS', category: 'technical', domain: 'Finance & Legal', patterns: [/\bgaap\b/i, /\bifrs\b/i] },
  { label: 'General Ledger & Reconciliation', category: 'technical', domain: 'Finance & Legal', patterns: [/\bgeneral\s+ledger\b/i, /\baccounts\s+(?:payable|receivable)\b/i, /\breconciliation\b/i] },
  { label: 'Internal / External Audit', category: 'technical', domain: 'Finance & Legal', patterns: [/\bexternal\s+audit\b/i, /\binternal\s+audit\b/i, /\btax\s+compliance\b/i] },
  { label: 'Quantitative Finance', category: 'technical', domain: 'Finance & Legal', patterns: [/\bquantitative\s+(?:finance|research|trading)\b/i] },
  { label: 'Algorithmic Trading', category: 'technical', domain: 'Finance & Legal', patterns: [/\balgorithmic\s+trading\b/i, /\bhigh[- ]frequency\s+trading\b/i] },
  { label: 'Derivatives Pricing', category: 'technical', domain: 'Finance & Legal', patterns: [/\bderivatives\s+pricing\b/i, /\bstochastic\s+calculus\b/i, /\bportfolio\s+optimization\b/i] },
  { label: 'Credit & Market Risk', category: 'technical', domain: 'Finance & Legal', patterns: [/\bcredit\s+risk\b/i, /\bmarket\s+risk\b/i, /\bvalue[- ]at[- ]risk\b/i] },
  { label: 'Actuarial Science', category: 'technical', domain: 'Finance & Legal', patterns: [/\bunderwriting\b/i, /\bactuarial\b/i] },
  { label: 'AML & KYC', category: 'technical', domain: 'Finance & Legal', patterns: [/\banti[- ]money\s+laundering\b/i, /\baml\b/i, /\bknow\s+your\s+customer\b/i, /\bkyc\b/i] },
  { label: 'Fraud Detection', category: 'technical', domain: 'Finance & Legal', patterns: [/\bfraud\s+detection\b/i, /\bsanctions\s+compliance\b/i] },
  { label: 'M&A / Due Diligence', category: 'technical', domain: 'Finance & Legal', patterns: [symRx('m&a'), /\bmergers\s+and\s+acquisitions\b/i, /\bdue\s+diligence\b/i] },
  { label: 'Venture Capital / Private Equity', category: 'technical', domain: 'Finance & Legal', patterns: [/\bventure\s+capital\b/i, /\bprivate\s+equity\b/i, /\bequity\s+research\b/i] },
  { label: 'Contract Drafting', category: 'technical', domain: 'Finance & Legal', patterns: [/\bcontract\s+(?:drafting|review|law)\b/i] },
  { label: 'Corporate Governance', category: 'technical', domain: 'Finance & Legal', patterns: [/\bcorporate\s+governance\b/i] },
  { label: 'Intellectual Property (IP)', category: 'technical', domain: 'Finance & Legal', patterns: [/\bintellectual\s+property\b/i, /\bpatent\s+(?:prosecution|law)\b/i, /\blegal\s+research\b/i, /\bregulatory\s+affairs\b/i, /\blitigation\b/i] },
  { label: 'SEO', category: 'technical', domain: 'Marketing & Sales', patterns: [/\bseo\b/i, /\bsearch\s+engine\s+optimization\b/i] },
  { label: 'SEM & PPC', category: 'technical', domain: 'Marketing & Sales', patterns: [/\bsem\b/i, /\bppc\b/i, /\bpaid\s+(?:search|social|media)\b/i] },
  { label: 'Performance Marketing', category: 'technical', domain: 'Marketing & Sales', patterns: [/\bperformance\s+marketing\b/i] },
  { label: 'CRO (Conversion Rate Optimization)', category: 'technical', domain: 'Marketing & Sales', patterns: [/\bconversion\s+rate\s+optimization\b/i] },
  { label: 'Product Marketing', category: 'technical', domain: 'Marketing & Sales', patterns: [/\bproduct\s+marketing\b/i] },
  { label: 'GTM Positioning', category: 'technical', domain: 'Marketing & Sales', patterns: [/\bmarket\s+research\b/i, /\bcompetitive\s+intelligence\b/i, /\bpublic\s+relations\b/i, /\bsocial\s+media\s+marketing\b/i] },
  { label: 'B2B / Enterprise Sales', category: 'technical', domain: 'Marketing & Sales', patterns: [/\benterprise\s+sales\b/i, /\bb2b\s+sales\b/i, /\bsaas\s+sales\b/i] },
  { label: 'Solution Selling', category: 'technical', domain: 'Marketing & Sales', patterns: [/\bsolution\s+selling\b/i, /\bmeddic\b/i] },
  { label: 'Pipeline Generation', category: 'technical', domain: 'Marketing & Sales', patterns: [/\bpipeline\s+generation\b/i, /\bquota\s+attainment\b/i, /\bcold\s+outreach\b/i] },
  { label: 'Account Management', category: 'technical', domain: 'Marketing & Sales', patterns: [/\baccount\s+management\b/i] },
  { label: 'Customer Success', category: 'technical', domain: 'Marketing & Sales', patterns: [/\bcustomer\s+success\b/i, /\bnet\s+revenue\s+retention\b/i, /\bchurn\s+reduction\b/i, /\bupsell(?:ing)?\b/i, /\bclient\s+onboarding\b/i] },
  { label: 'Revenue Operations (RevOps)', category: 'technical', domain: 'Marketing & Sales', patterns: [/\brevops\b/i, /\brevenue\s+operations\b/i, /\bsales\s+operations\b/i, /\bsales\s+enablement\b/i] },
  { label: 'Patient Care & Triage', category: 'technical', domain: 'Healthcare & Science', patterns: [/\bpatient\s+care\b/i, /\btriage\b/i, /\bvital\s+signs\b/i] },
  { label: 'Clinical Assessment', category: 'technical', domain: 'Healthcare & Science', patterns: [/\bclinical\s+assessment\b/i, /\bacute\s+care\b/i, /\bicu\b/i] },
  { label: 'Phlebotomy & Wound Care', category: 'technical', domain: 'Healthcare & Science', patterns: [/\bphlebotomy\b/i, /\bwound\s+care\b/i] },
  { label: 'Medical Coding (ICD-10 / CPT)', category: 'technical', domain: 'Healthcare & Science', patterns: [/\bmedical\s+(?:coding|billing)\b/i, /\bicd[- ]?10\b/i, /\bcpt\s+coding\b/i] },
  { label: 'Health Informatics (HL7 / FHIR)', category: 'technical', domain: 'Healthcare & Science', patterns: [/\bhealth\s+informatics\b/i, /\bhl7\b/i, /\bfhir\b/i] },
  { label: 'Clinical Trials & GCP', category: 'technical', domain: 'Healthcare & Science', patterns: [/\bclinical\s+(?:trials?|research)\b/i, /\bgood\s+clinical\s+practice\b/i] },
  { label: 'Pharmacovigilance', category: 'technical', domain: 'Healthcare & Science', patterns: [/\bpharmacovigilance\b/i, /\bpharmacology\b/i, /\bbiostatistics\b/i] },
  { label: 'Bioinformatics & Genomics', category: 'technical', domain: 'Healthcare & Science', patterns: [/\bbioinformatics\b/i, /\bgenomics\b/i] },
  { label: 'CRISPR', category: 'technical', domain: 'Healthcare & Science', patterns: [/\bcrispr\b/i] },
  { label: 'PCR / qPCR / ELISA', category: 'technical', domain: 'Healthcare & Science', patterns: [/\bpcr\b/i, /\bqpcr\b/i, /\belisa\b/i] },
  { label: 'Flow Cytometry', category: 'technical', domain: 'Healthcare & Science', patterns: [/\bflow\s+cytometry\b/i, /\bcell\s+culture\b/i, /\bmass\s+spectrometry\b/i, /\bhplc\b/i] },
  { label: 'Curriculum Development', category: 'technical', domain: 'Education', patterns: [/\bcurriculum\s+(?:design|development)\b/i, /\bcurricula\b/i] },
  { label: 'Instructional Design', category: 'technical', domain: 'Education', patterns: [/\binstructional\s+design\b/i, /\baddie\b/i] },
  { label: 'Pedagogy & Student Assessment', category: 'technical', domain: 'Education', patterns: [/\bpedagogy\b/i, /\blesson\s+planning\b/i, /\bstudent\s+assessment\b/i, /\bclass\s+certification\s+exams?\b/i] },
  { label: 'Supply Chain & Logistics', category: 'technical', domain: 'Operations & Trades', patterns: [/\bsupply\s+chains?\b/i, /\blogistics\b/i, /\bfreight\s+forwarding\b/i] },
  { label: 'Demand Planning', category: 'technical', domain: 'Operations & Trades', patterns: [/\bdemand\s+planning\b/i] },
  { label: 'S&OP', category: 'technical', domain: 'Operations & Trades', patterns: [symRx('s&op')] },
  { label: 'Inventory & Warehouse Management', category: 'technical', domain: 'Operations & Trades', patterns: [/\binventory\s+management\b/i, /\bwarehouse\s+management\b/i, /\blast[- ]mile\s+delivery\b/i, /\bcustoms\s+clearance\b/i] },
  { label: 'Procurement & Strategic Sourcing', category: 'technical', domain: 'Operations & Trades', patterns: [/\bprocurement\b/i, /\bstrategic\s+sourcing\b/i, /\bvendor\s+management\b/i, /\brfp\b/i] },
  { label: 'Talent Acquisition', category: 'technical', domain: 'Operations & Trades', patterns: [/\btalent\s+acquisition\b/i] },
  { label: 'Technical Recruiting', category: 'technical', domain: 'Operations & Trades', patterns: [/\btechnical\s+recruiting\b/i] },
  { label: 'HR Operations', category: 'technical', domain: 'Operations & Trades', patterns: [/\bemployee\s+relations\b/i, /\bcompensation\s+and\s+benefits\b/i, /\bpayroll\s+processing\b/i, /\bworkforce\s+planning\b/i] },
  { label: 'Quality Assurance (QA)', category: 'technical', domain: 'Software QA', patterns: [/\bquality\s+assurance\b/i] },
  { label: 'Test Automation', category: 'technical', domain: 'Software QA', patterns: [/\btest\s+automation\b/i] },
  { label: 'E2E / Regression / Load Testing', category: 'technical', domain: 'Software QA', patterns: [/\bend[- ]to[- ]end\s+testing\b/i, /\be2e\s+testing\b/i, /\bregression\s+testing\b/i, /\bload\s+testing\b/i, /\bunit\s+testing\b/i] },
  { label: 'HVAC & CNC Machining', category: 'technical', domain: 'Operations & Trades', patterns: [/\bblueprint\s+reading\b/i, /\bhvac\b/i, /\bcnc\s+machining\b/i] },
  { label: 'MIG / TIG Welding', category: 'technical', domain: 'Operations & Trades', patterns: [/\bmig\s+welding\b/i, /\btig\s+welding\b/i] },
  { label: 'High-Voltage & Power Grids', category: 'technical', domain: 'Operations & Trades', patterns: [/\bpreventive\s+maintenance\b/i, /\bhydraulics\b/i, /\bpneumatics\b/i, /\bhigh[- ]voltage\b/i, /\bpower\s+grids?\b/i] },

  // Multi-World & Tactical Hard Skills
  { label: 'Tactical CQC & Squad Vanguard Ops', category: 'technical', domain: 'Multi-World & Tactical', patterns: [/\bclose[- ]quarters\s+combat\b/i, /\bcqc\b/i, /\btactical\s+(?:reconnaissance|breaching|vanguard|firearms|marksmanship|field\s+commander|deployments?)\b/i, /\bsquad\s+deployments?\b/i, /\bswordsmanship\b/i] },
  { label: 'Originium Arts & Thaumaturgy', category: 'technical', domain: 'Multi-World & Tactical', patterns: [/\boriginium\s+arts\b/i, /\bthaumaturg(?:y|ical)\b/i, /\barcane\s+warding\b/i, /\bspellcraft\b/i, /\bmagecraft\b/i, /\bcrestology\b/i] },
  { label: 'Ether & Elemental Resonance', category: 'technical', domain: 'Multi-World & Tactical', patterns: [/\bether\s+(?:aptitude|manipulation|resonance)\b/i, /\bmana\s+(?:channeling|circuits?|affinity|depletion)\b/i, /\belemental\s+resonance\b/i, /\bchannel\s+multiple\s+elements\b/i, /\btuning\s+marks\b/i] },
  { label: 'Anomaly & Hazard Containment', category: 'technical', domain: 'Multi-World & Tactical', patterns: [/\banomaly\s+(?:containment|suppression|investigation|hunter)\b/i, /\bmemetic\s+hazard/i, /\bcognitohazard/i, /\bdimensional\s+rift/i, /\boripathy\b/i, /\bblack\s+ring\b/i, /\bstellaron\b/i, /\bred\s+tide\b/i] },
  { label: 'Hollow & Spatial Rift Navigation', category: 'technical', domain: 'Multi-World & Tactical', patterns: [/\bhollow\s+(?:navigation|raiding|carrot|deep\s+dive)\b/i, /\bcarrot\s+navigation\b/i, /\btartarus\b/i, /\bdark\s+hour\b/i] },
  { label: 'Mecha, Construct & T-Doll Command', category: 'technical', domain: 'Multi-World & Tactical', patterns: [/\bmecha\s+piloting\b/i, /\bexo[- ]?(?:frame|suit|skeleton)\b/i, /\bneural\s+cloud\b/i, /\btactical\s+dolls?\b/i, /\bt-dolls?\b/i, /\bconstruct\s+squad\b/i, /\bpower\s+armor\b/i] },
  { label: 'Cyberware & Neural-Link Synchronization', category: 'technical', domain: 'Multi-World & Tactical', patterns: [/\bcyberware\b/i, /\bneural[- ]link(?:ed)?\b/i, /\bbraindance\b/i, /\bcybernetic\s+(?:implant|constructs?)\b/i, /\bm\.i\.n\.d\.\s+beacon\b/i, /\bprosthetic\s+clock\b/i] },
  { label: 'Netrunning & ICE Intrusion', category: 'technical', domain: 'Multi-World & Tactical', patterns: [/\bnetrunning\b/i, /\bblack\s+ice\b/i] },
  { label: 'Astrogation, Airship & Heavy Crawler Helm', category: 'technical', domain: 'Multi-World & Tactical', patterns: [/\bastrogat(?:ion|e)\b/i, /\bvoidcraft\b/i, /\bstarship\s+(?:engineering|navigation|helm)\b/i, /\bairship\s+helm\b/i, /\bskyworthiness\b/i, /\bmobile\s+base\s+crawler\b/i] },
  { label: 'Alchemy, Relic Appraisal & Homesteading', category: 'technical', domain: 'Multi-World & Tactical', patterns: [/\balchem(?:y|ical)\b/i, /\bpotion\s+(?:brewing|synthesis)\b/i, /\brelic\s+appraisal\b/i, /\bantique\s+appraisals?\b/i, /\bhomestead\s+farming\b/i, /\bkibo\b/i] },
  { label: 'Heroic Spirit, Persona & Echo Summoning', category: 'technical', domain: 'Multi-World & Tactical', patterns: [/\bheroic\s+spirits?\b/i, /\bprimal\s+beasts?\b/i, /\bpersona(?:-users?|\s+orpheus|\s+awakening)?\b/i, /\btacet\s+discord\s+echoes\b/i, /\bmirror\s+world\s+identities\b/i] },
  { label: 'Forensic Deduction & Interrogation', category: 'technical', domain: 'Multi-World & Tactical', patterns: [/\breconstruct\s+crime\s+scenes?\b/i, /\bmind\s+palace\b/i, /\binterrogat(?:e|ion)\b/i, /\bfableborne\s+homicides?\b/i] },
  { label: 'Athletic Conditioning & Race Strategy', category: 'technical', domain: 'Multi-World & Tactical', patterns: [/\btraining\s+regimens?\b/i, /\bsports\s+physiology\b/i, /\brace\s+tactics\b/i] },
  { label: 'Automated Factory & Production Lines', category: 'technical', domain: 'Multi-World & Tactical', patterns: [/\bautomated\s+industry\s+complex\b/i, /\bproduction\s+lines\b/i] },

  // ═══════════════════════════════════════════════════════════════════════════
  // 2. TOOLS, FRAMEWORKS & PLATFORMS (category: 'tool')
  // ═══════════════════════════════════════════════════════════════════════════
  { label: 'React', category: 'tool', domain: 'Frontend & Mobile', patterns: [/\breact(?:\.js|js)?\b(?!\s+native)/i] },
  { label: 'Next.js', category: 'tool', domain: 'Frontend & Mobile', patterns: [/\bnext(?:\.js|js)\b/i] },
  { label: 'Vue.js', category: 'tool', domain: 'Frontend & Mobile', patterns: [/\bvue(?:\.js|js|\s*3)?\b/i] },
  { label: 'Nuxt', category: 'tool', domain: 'Frontend & Mobile', patterns: [/\bnuxt(?:\.js|js)?\b/i] },
  { label: 'Angular', category: 'tool', domain: 'Frontend & Mobile', patterns: [/\bangular(?:js|\s*\d+)?\b/i] },
  { label: 'Svelte', category: 'tool', domain: 'Frontend & Mobile', patterns: [/\bsvelte\b/i] },
  { label: 'SvelteKit', category: 'tool', domain: 'Frontend & Mobile', patterns: [/\bsveltekit\b/i] },
  { label: 'SolidJS', category: 'tool', domain: 'Frontend & Mobile', patterns: [/\bsolidjs\b/i] },
  { label: 'Astro', category: 'tool', domain: 'Frontend & Mobile', patterns: [/\bastro\.build\b/i] },
  { label: 'Remix', category: 'tool', domain: 'Frontend & Mobile', patterns: [/\bremix\.run\b/i] },
  { label: 'Qwik', category: 'tool', domain: 'Frontend & Mobile', patterns: [/\bqwik\b/i] },
  { label: 'Tailwind CSS', category: 'tool', domain: 'Frontend & Mobile', patterns: [/\btailwind(?:\s*css)?\b/i] },
  { label: 'Sass / SCSS', category: 'tool', domain: 'Frontend & Mobile', patterns: [/\bsass\b/i, /\bscss\b/i] },
  { label: 'Styled Components', category: 'tool', domain: 'Frontend & Mobile', patterns: [/\bstyled[- ]components\b/i] },
  { label: 'Shadcn UI', category: 'tool', domain: 'Frontend & Mobile', patterns: [/\bshadcn\b/i] },
  { label: 'Radix UI', category: 'tool', domain: 'Frontend & Mobile', patterns: [/\bradix\s+ui\b/i] },
  { label: 'Redux', category: 'tool', domain: 'Frontend & Mobile', patterns: [/\bredux(?:\s+toolkit)?\b/i] },
  { label: 'Zustand', category: 'tool', domain: 'Frontend & Mobile', patterns: [/\bzustand\b/i] },
  { label: 'TanStack Query', category: 'tool', domain: 'Frontend & Mobile', patterns: [/\btanstack\s+query\b/i, /\breact\s+query\b/i] },
  { label: 'MobX', category: 'tool', domain: 'Frontend & Mobile', patterns: [/\bmobx\b/i] },
  { label: 'RxJS', category: 'tool', domain: 'Frontend & Mobile', patterns: [/\brxjs\b/i] },
  { label: 'Vite', category: 'tool', domain: 'Frontend & Mobile', patterns: [/\bvite\b/i] },
  { label: 'Webpack', category: 'tool', domain: 'Frontend & Mobile', patterns: [/\bwebpack\b/i] },
  { label: 'Rollup', category: 'tool', domain: 'Frontend & Mobile', patterns: [/\brollup\b/i] },
  { label: 'esbuild', category: 'tool', domain: 'Frontend & Mobile', patterns: [/\besbuild\b/i] },
  { label: 'Turbopack', category: 'tool', domain: 'Frontend & Mobile', patterns: [/\bturbopack\b/i] },
  { label: 'Three.js', category: 'tool', domain: 'Frontend & Mobile', patterns: [/\bthree(?:\.js|js)\b/i] },
  { label: 'WebGL', category: 'tool', domain: 'Frontend & Mobile', patterns: [/\bwebgl\b/i] },
  { label: 'WebGPU', category: 'tool', domain: 'Frontend & Mobile', patterns: [/\bwebgpu\b/i] },
  { label: 'Babylon.js', category: 'tool', domain: 'Frontend & Mobile', patterns: [/\bbabylon(?:\.js|js)\b/i] },
  { label: 'PixiJS', category: 'tool', domain: 'Frontend & Mobile', patterns: [/\bpixi(?:\.js|js)\b/i] },
  { label: 'React Native', category: 'tool', domain: 'Frontend & Mobile', patterns: [/\breact\s+native\b/i] },
  { label: 'Expo', category: 'tool', domain: 'Frontend & Mobile', patterns: [/\bexpo\s+(?:router|sdk)\b/i] },
  { label: 'Flutter', category: 'tool', domain: 'Frontend & Mobile', patterns: [/\bflutter\b/i] },
  { label: 'SwiftUI', category: 'tool', domain: 'Frontend & Mobile', patterns: [/\bswiftui\b/i] },
  { label: 'UIKit', category: 'tool', domain: 'Frontend & Mobile', patterns: [/\buikit\b/i] },
  { label: 'Xcode', category: 'tool', domain: 'Frontend & Mobile', patterns: [/\bxcode\b/i, /\bcocoapods\b/i] },
  { label: 'Jetpack Compose', category: 'tool', domain: 'Frontend & Mobile', patterns: [/\bjetpack\s+compose\b/i] },
  { label: 'Android SDK', category: 'tool', domain: 'Frontend & Mobile', patterns: [/\bandroid\s+(?:sdk|studio|ndk)\b/i] },
  { label: 'Electron', category: 'tool', domain: 'Frontend & Mobile', patterns: [/\belectron(?:\.js|js)?\b/i] },
  { label: 'Tauri', category: 'tool', domain: 'Frontend & Mobile', patterns: [/\btauri\b/i] },
  { label: 'Qt', category: 'tool', domain: 'Frontend & Mobile', patterns: [symRx('qt\\s*(?:5|6|framework|widgets|qml)')] },
  { label: 'WPF / WinUI', category: 'tool', domain: 'Frontend & Mobile', patterns: [/\bwpf\b/i, /\bwinui\b/i] },
  { label: 'Node.js', category: 'tool', domain: 'Backend & Runtimes', patterns: [/\bnode(?:\.js|js)?\b/i] },
  { label: 'Bun', category: 'tool', domain: 'Backend & Runtimes', patterns: [/\bbun(?:\.sh|\s+runtime)\b/i] },
  { label: 'Deno', category: 'tool', domain: 'Backend & Runtimes', patterns: [/\bdeno\b/i] },
  { label: 'Express', category: 'tool', domain: 'Backend & Runtimes', patterns: [/\bexpress(?:\.js|js)?\b/i] },
  { label: 'Fastify', category: 'tool', domain: 'Backend & Runtimes', patterns: [/\bfastify\b/i] },
  { label: 'NestJS', category: 'tool', domain: 'Backend & Runtimes', patterns: [/\bnestjs\b/i] },
  { label: 'Hono', category: 'tool', domain: 'Backend & Runtimes', patterns: [/\bhono\b/i] },
  { label: 'tRPC', category: 'tool', domain: 'Backend & Runtimes', patterns: [/\btrpc\b/i] },
  { label: 'FastAPI', category: 'tool', domain: 'Backend & Runtimes', patterns: [/\bfastapi\b/i] },
  { label: 'Flask', category: 'tool', domain: 'Backend & Runtimes', patterns: [/\bflask\b/i] },
  { label: 'Django', category: 'tool', domain: 'Backend & Runtimes', patterns: [/\bdjango\b/i] },
  { label: 'Pydantic', category: 'tool', domain: 'Backend & Runtimes', patterns: [/\bpydantic\b/i] },
  { label: 'Celery', category: 'tool', domain: 'Backend & Runtimes', patterns: [/\bcelery\b/i] },
  { label: 'Spring Boot', category: 'tool', domain: 'Backend & Runtimes', patterns: [/\bspring\s+boot\b/i, /\bspring\s+framework\b/i] },
  { label: 'Quarkus', category: 'tool', domain: 'Backend & Runtimes', patterns: [/\bquarkus\b/i] },
  { label: 'Hibernate', category: 'tool', domain: 'Backend & Runtimes', patterns: [/\bhibernate\b/i] },
  { label: '.NET / ASP.NET Core', category: 'tool', domain: 'Backend & Runtimes', patterns: [symRx('\\.net(?:\\s+core|\\s+[56789])?'), symRx('asp\\.net(?:\\s+core)?')] },
  { label: 'Entity Framework', category: 'tool', domain: 'Backend & Runtimes', patterns: [/\bentity\s+framework\b/i] },
  { label: 'Blazor', category: 'tool', domain: 'Backend & Runtimes', patterns: [/\bblazor\b/i] },
  { label: 'Laravel', category: 'tool', domain: 'Backend & Runtimes', patterns: [/\blaravel\b/i] },
  { label: 'Symfony', category: 'tool', domain: 'Backend & Runtimes', patterns: [/\bsymfony\b/i] },
  { label: 'Ruby on Rails', category: 'tool', domain: 'Backend & Runtimes', patterns: [/\bruby\s+on\s+rails\b/i, /\brails\b(?!\s+to\s+trails)/i] },
  { label: 'Apache Kafka', category: 'tool', domain: 'Backend & Runtimes', patterns: [/\bkafka\b/i] },
  { label: 'Redpanda', category: 'tool', domain: 'Backend & Runtimes', patterns: [/\bredpanda\b/i] },
  { label: 'Pulsar', category: 'tool', domain: 'Backend & Runtimes', patterns: [/\bpulsar\b/i] },
  { label: 'RabbitMQ', category: 'tool', domain: 'Backend & Runtimes', patterns: [/\brabbitmq\b/i] },
  { label: 'NATS', category: 'tool', domain: 'Backend & Runtimes', patterns: [/\bnats\b/i] },
  { label: 'BullMQ', category: 'tool', domain: 'Backend & Runtimes', patterns: [/\bbullmq\b/i, /\bactivemq\b/i, /\bzeromq\b/i] },
  { label: 'Playwright', category: 'tool', domain: 'Testing Tools', patterns: [/\bplaywright\b/i] },
  { label: 'Cypress', category: 'tool', domain: 'Testing Tools', patterns: [/\bcypress\b/i] },
  { label: 'Selenium', category: 'tool', domain: 'Testing Tools', patterns: [/\bselenium\b/i] },
  { label: 'Vitest', category: 'tool', domain: 'Testing Tools', patterns: [/\bvitest\b/i] },
  { label: 'Jest', category: 'tool', domain: 'Testing Tools', patterns: [/\bjest\b/i] },
  { label: 'PyTest', category: 'tool', domain: 'Testing Tools', patterns: [/\bpytest\b/i] },
  { label: 'Appium', category: 'tool', domain: 'Testing Tools', patterns: [/\bappium\b/i] },
  { label: 'k6 / JMeter', category: 'tool', domain: 'Testing Tools', patterns: [/\bk6\b/i, /\bjmeter\b/i] },
  { label: 'PyTorch', category: 'tool', domain: 'AI & ML Tools', patterns: [/\bpytorch\b/i] },
  { label: 'TensorFlow', category: 'tool', domain: 'AI & ML Tools', patterns: [/\btensorflow\b/i] },
  { label: 'Keras', category: 'tool', domain: 'AI & ML Tools', patterns: [/\bkeras\b/i, /\btflite\b/i] },
  { label: 'JAX', category: 'tool', domain: 'AI & ML Tools', patterns: [/\bjax\b/i] },
  { label: 'Flax', category: 'tool', domain: 'AI & ML Tools', patterns: [/\bflax\b/i] },
  { label: 'Hugging Face', category: 'tool', domain: 'AI & ML Tools', patterns: [/\bhugging\s*face\b/i] },
  { label: 'Diffusers', category: 'tool', domain: 'AI & ML Tools', patterns: [/\bdiffusers\b/i] },
  { label: 'LangChain', category: 'tool', domain: 'AI & ML Tools', patterns: [/\blangchain\b/i] },
  { label: 'LangGraph', category: 'tool', domain: 'AI & ML Tools', patterns: [/\blanggraph\b/i] },
  { label: 'LlamaIndex', category: 'tool', domain: 'AI & ML Tools', patterns: [/\bllamaindex\b/i] },
  { label: 'AutoGen', category: 'tool', domain: 'AI & ML Tools', patterns: [/\bautogen\b/i] },
  { label: 'CrewAI', category: 'tool', domain: 'AI & ML Tools', patterns: [/\bcrewai\b/i] },
  { label: 'vLLM', category: 'tool', domain: 'AI & ML Tools', patterns: [/\bvllm\b/i] },
  { label: 'TensorRT-LLM', category: 'tool', domain: 'AI & ML Tools', patterns: [/\btensorrt(?:-llm)?\b/i] },
  { label: 'Ollama', category: 'tool', domain: 'AI & ML Tools', patterns: [/\bollama\b/i] },
  { label: 'llama.cpp', category: 'tool', domain: 'AI & ML Tools', patterns: [/\bllama\.cpp\b/i] },
  { label: 'ONNX', category: 'tool', domain: 'AI & ML Tools', patterns: [/\bonnx(?:\s+runtime)?\b/i] },
  { label: 'scikit-learn', category: 'tool', domain: 'AI & ML Tools', patterns: [/\bscikit[- ]learn\b/i, /\bsklearn\b/i] },
  { label: 'XGBoost', category: 'tool', domain: 'AI & ML Tools', patterns: [/\bxgboost\b/i] },
  { label: 'LightGBM', category: 'tool', domain: 'AI & ML Tools', patterns: [/\blightgbm\b/i, /\bcatboost\b/i] },
  { label: 'Pandas', category: 'tool', domain: 'AI & ML Tools', patterns: [/\bpandas\b/i] },
  { label: 'NumPy', category: 'tool', domain: 'AI & ML Tools', patterns: [/\bnumpy\b/i] },
  { label: 'Polars', category: 'tool', domain: 'AI & ML Tools', patterns: [/\bpolars\b/i] },
  { label: 'SciPy', category: 'tool', domain: 'AI & ML Tools', patterns: [/\bscipy\b/i] },
  { label: 'Matplotlib', category: 'tool', domain: 'AI & ML Tools', patterns: [/\bmatplotlib\b/i] },
  { label: 'Jupyter', category: 'tool', domain: 'AI & ML Tools', patterns: [/\bjupyter\b/i] },
  { label: 'OpenCV', category: 'tool', domain: 'AI & ML Tools', patterns: [/\bopencv\b/i] },
  { label: 'YOLO', category: 'tool', domain: 'AI & ML Tools', patterns: [/\byolov?\d*\b/i, /\bultralytics\b/i] },
  { label: 'MediaPipe', category: 'tool', domain: 'AI & ML Tools', patterns: [/\bmediapipe\b/i, /\bsam\s*2\b/i] },
  { label: 'Whisper', category: 'tool', domain: 'AI & ML Tools', patterns: [/\bwhisper\b/i] },
  { label: 'ElevenLabs', category: 'tool', domain: 'AI & ML Tools', patterns: [/\belevenlabs\b/i, /\bcoqui\b/i] },
  { label: 'FFmpeg', category: 'tool', domain: 'AI & ML Tools', patterns: [/\bffmpeg\b/i, /\bwebrtc\s+vad\b/i, /\bsilero\b/i] },
  { label: 'MLflow', category: 'tool', domain: 'AI & ML Tools', patterns: [/\bmlflow\b/i] },
  { label: 'Weights & Biases (W&B)', category: 'tool', domain: 'AI & ML Tools', patterns: [/\bweights\s*(?:&|and)\s*biases\b/i, /\bwandb\b/i] },
  { label: 'Kubeflow', category: 'tool', domain: 'AI & ML Tools', patterns: [/\bkubeflow\b/i] },
  { label: 'Airflow', category: 'tool', domain: 'AI & ML Tools', patterns: [/\bairflow\b/i] },
  { label: 'Ray', category: 'tool', domain: 'AI & ML Tools', patterns: [/\bray\s+(?:train|serve|cluster)\b/i] },
  { label: 'OpenAI API', category: 'tool', domain: 'AI & ML Tools', patterns: [/\bopenai\s+api\b/i] },
  { label: 'Anthropic API', category: 'tool', domain: 'AI & ML Tools', patterns: [/\banthropic\b/i, /\bclaude\s+(?:api|sdk|code)\b/i] },
  { label: 'Gemini API', category: 'tool', domain: 'AI & ML Tools', patterns: [/\bgemini\s+api\b/i, /\bvertex\s+ai\b/i] },
  { label: 'AWS Bedrock', category: 'tool', domain: 'AI & ML Tools', patterns: [/\baws\s+bedrock\b/i, /\bopenrouter\b/i] },
  { label: 'PostgreSQL', category: 'tool', domain: 'Databases & Data Platforms', patterns: [/\bpostgres(?:ql)?\b/i] },
  { label: 'Supabase', category: 'tool', domain: 'Databases & Data Platforms', patterns: [/\bsupabase\b/i] },
  { label: 'PostGIS', category: 'tool', domain: 'Databases & Data Platforms', patterns: [/\bpostgis\b/i] },
  { label: 'MySQL', category: 'tool', domain: 'Databases & Data Platforms', patterns: [/\bmysql\b/i] },
  { label: 'MariaDB', category: 'tool', domain: 'Databases & Data Platforms', patterns: [/\bmariadb\b/i] },
  { label: 'PlanetScale', category: 'tool', domain: 'Databases & Data Platforms', patterns: [/\bplanetscale\b/i] },
  { label: 'SQLite', category: 'tool', domain: 'Databases & Data Platforms', patterns: [/\bsqlite\b/i] },
  { label: 'DuckDB', category: 'tool', domain: 'Databases & Data Platforms', patterns: [/\bduckdb\b/i] },
  { label: 'Turso', category: 'tool', domain: 'Databases & Data Platforms', patterns: [/\bturso\b/i, /\blibsql\b/i] },
  { label: 'SQL Server', category: 'tool', domain: 'Databases & Data Platforms', patterns: [/\bsql\s+server\b/i, /\bmssql\b/i] },
  { label: 'Oracle Database', category: 'tool', domain: 'Databases & Data Platforms', patterns: [/\boracle\s+(?:db|database|\d+c)\b/i, /\bdb2\b/i] },
  { label: 'MongoDB', category: 'tool', domain: 'Databases & Data Platforms', patterns: [/\bmongodb\b/i] },
  { label: 'Firestore', category: 'tool', domain: 'Databases & Data Platforms', patterns: [/\bfirestore\b/i, /\bfirebase\b/i] },
  { label: 'Couchbase', category: 'tool', domain: 'Databases & Data Platforms', patterns: [/\bcouchbase\b/i] },
  { label: 'Redis', category: 'tool', domain: 'Databases & Data Platforms', patterns: [/\bredis\b/i] },
  { label: 'Valkey', category: 'tool', domain: 'Databases & Data Platforms', patterns: [/\bvalkey\b/i] },
  { label: 'Memcached', category: 'tool', domain: 'Databases & Data Platforms', patterns: [/\bmemcached\b/i] },
  { label: 'Cassandra', category: 'tool', domain: 'Databases & Data Platforms', patterns: [/\bcassandra\b/i] },
  { label: 'ScyllaDB', category: 'tool', domain: 'Databases & Data Platforms', patterns: [/\bscylladb\b/i] },
  { label: 'DynamoDB', category: 'tool', domain: 'Databases & Data Platforms', patterns: [/\bdynamodb\b/i, /\bcosmos\s*db\b/i, /\bbigtable\b/i] },
  { label: 'Elasticsearch', category: 'tool', domain: 'Databases & Data Platforms', patterns: [/\belasticsearch\b/i] },
  { label: 'OpenSearch', category: 'tool', domain: 'Databases & Data Platforms', patterns: [/\bopensearch\b/i] },
  { label: 'ClickHouse', category: 'tool', domain: 'Databases & Data Platforms', patterns: [/\bclickhouse\b/i] },
  { label: 'Algolia', category: 'tool', domain: 'Databases & Data Platforms', patterns: [/\balgolia\b/i] },
  { label: 'Meilisearch', category: 'tool', domain: 'Databases & Data Platforms', patterns: [/\bmeilisearch\b/i] },
  { label: 'Pinecone', category: 'tool', domain: 'Databases & Data Platforms', patterns: [/\bpinecone\b/i] },
  { label: 'Qdrant', category: 'tool', domain: 'Databases & Data Platforms', patterns: [/\bqdrant\b/i] },
  { label: 'Milvus', category: 'tool', domain: 'Databases & Data Platforms', patterns: [/\bmilvus\b/i] },
  { label: 'FAISS', category: 'tool', domain: 'Databases & Data Platforms', patterns: [/\bfaiss\b/i] },
  { label: 'Weaviate', category: 'tool', domain: 'Databases & Data Platforms', patterns: [/\bweaviate\b/i] },
  { label: 'ChromaDB', category: 'tool', domain: 'Databases & Data Platforms', patterns: [/\bchromadb\b/i] },
  { label: 'pgvector', category: 'tool', domain: 'Databases & Data Platforms', patterns: [/\bpgvector\b/i] },
  { label: 'Neo4j', category: 'tool', domain: 'Databases & Data Platforms', patterns: [/\bneo4j\b/i, /\bgraph\s+database(?:s)?\b/i, /\bcypher\b/i, /\bamazons?\s+neptune\b/i] },
  { label: 'Prisma', category: 'tool', domain: 'Databases & Data Platforms', patterns: [/\bprisma\b/i] },
  { label: 'Drizzle ORM', category: 'tool', domain: 'Databases & Data Platforms', patterns: [/\bdrizzle\s+orm\b/i] },
  { label: 'TypeORM', category: 'tool', domain: 'Databases & Data Platforms', patterns: [/\btypeorm\b/i] },
  { label: 'SQLAlchemy', category: 'tool', domain: 'Databases & Data Platforms', patterns: [/\bsqlalchemy\b/i] },
  { label: 'Snowflake', category: 'tool', domain: 'Databases & Data Platforms', patterns: [/\bsnowflake\b/i] },
  { label: 'BigQuery', category: 'tool', domain: 'Databases & Data Platforms', patterns: [/\bbigquery\b/i] },
  { label: 'Redshift', category: 'tool', domain: 'Databases & Data Platforms', patterns: [/\bredshift\b/i] },
  { label: 'Databricks', category: 'tool', domain: 'Databases & Data Platforms', patterns: [/\bdatabricks\b/i] },
  { label: 'Delta Lake', category: 'tool', domain: 'Databases & Data Platforms', patterns: [/\bdelta\s+lake\b/i, /\bapache\s+iceberg\b/i] },
  { label: 'Apache Spark', category: 'tool', domain: 'Databases & Data Platforms', patterns: [/\bapache\s+spark\b/i] },
  { label: 'PySpark', category: 'tool', domain: 'Databases & Data Platforms', patterns: [/\bpyspark\b/i] },
  { label: 'Apache Flink', category: 'tool', domain: 'Databases & Data Platforms', patterns: [/\bapache\s+flink\b/i] },
  { label: 'dbt', category: 'tool', domain: 'Databases & Data Platforms', patterns: [/\bdbt\b/i] },
  { label: 'Dagster', category: 'tool', domain: 'Databases & Data Platforms', patterns: [/\bdagster\b/i] },
  { label: 'Prefect', category: 'tool', domain: 'Databases & Data Platforms', patterns: [/\bprefect\b/i] },
  { label: 'Tableau', category: 'tool', domain: 'Databases & Data Platforms', patterns: [/\btableau\b/i] },
  { label: 'Power BI', category: 'tool', domain: 'Databases & Data Platforms', patterns: [/\bpower\s*bi\b/i] },
  { label: 'Looker', category: 'tool', domain: 'Databases & Data Platforms', patterns: [/\blooker\b/i] },
  { label: 'Metabase', category: 'tool', domain: 'Databases & Data Platforms', patterns: [/\bmetabase\b/i, /\bsuperset\b/i, /\bqlik\b/i] },
  { label: 'Microsoft Excel (Advanced)', category: 'tool', domain: 'Databases & Data Platforms', patterns: [/\bexcel\b/i, /\bpivot\s+table(?:s)?\b/i, /\bxlookup\b/i, /\bvlookup\b/i, /\bpower\s+query\b/i, /\bvba\b/i] },
  { label: 'Google Sheets (Advanced)', category: 'tool', domain: 'Databases & Data Platforms', patterns: [/\bgoogle\s+sheets\b/i] },
  { label: 'AWS (EC2, S3, Lambda, EKS)', category: 'tool', domain: 'Cloud & DevOps', patterns: [/\baws\b/i, /\bamazon\s+web\s+services\b/i, /\bec2\b/i, /\bs3\b/i, /\blambda\b/i, /\beks\b/i, /\becs\b/i, /\bcloudformation\b/i] },
  { label: 'GCP (GKE, Cloud Run)', category: 'tool', domain: 'Cloud & DevOps', patterns: [/\bgcp\b/i, /\bgoogle\s+cloud\b/i, /\bgke\b/i, /\bcloud\s+run\b/i] },
  { label: 'Microsoft Azure', category: 'tool', domain: 'Cloud & DevOps', patterns: [/\bazure\b/i, /\baks\b/i, /\bazure\s+devops\b/i] },
  { label: 'Cloudflare', category: 'tool', domain: 'Cloud & DevOps', patterns: [/\bcloudflare\s*(?:workers|pages|r2|cdn)?\b/i] },
  { label: 'Vercel', category: 'tool', domain: 'Cloud & DevOps', patterns: [/\bvercel\b/i] },
  { label: 'Netlify', category: 'tool', domain: 'Cloud & DevOps', patterns: [/\bnetlify\b/i] },
  { label: 'Fly.io', category: 'tool', domain: 'Cloud & DevOps', patterns: [/\bfly\.io\b/i] },
  { label: 'Docker', category: 'tool', domain: 'Cloud & DevOps', patterns: [/\bdocker\b/i] },
  { label: 'Podman', category: 'tool', domain: 'Cloud & DevOps', patterns: [/\bpodman\b/i, /\bcontainerd\b/i, /\bdevcontainer/i] },
  { label: 'Kubernetes (K8s)', category: 'tool', domain: 'Cloud & DevOps', patterns: [/\bkubernetes\b/i, /\bk8s\b/i] },
  { label: 'Helm', category: 'tool', domain: 'Cloud & DevOps', patterns: [/\bhelm\b/i] },
  { label: 'Istio', category: 'tool', domain: 'Cloud & DevOps', patterns: [/\bistio\b/i] },
  { label: 'ArgoCD', category: 'tool', domain: 'Cloud & DevOps', patterns: [/\bargocd\b/i] },
  { label: 'Terraform', category: 'tool', domain: 'Cloud & DevOps', patterns: [/\bterraform\b/i] },
  { label: 'OpenTofu', category: 'tool', domain: 'Cloud & DevOps', patterns: [/\bopentofu\b/i] },
  { label: 'Pulumi', category: 'tool', domain: 'Cloud & DevOps', patterns: [/\bpulumi\b/i] },
  { label: 'Ansible', category: 'tool', domain: 'Cloud & DevOps', patterns: [/\bansible\b/i, /\binfrastructure\s+as\s+code\b/i] },
  { label: 'GitHub Actions', category: 'tool', domain: 'Cloud & DevOps', patterns: [/\bgithub\s+actions\b/i] },
  { label: 'GitLab CI', category: 'tool', domain: 'Cloud & DevOps', patterns: [/\bgitlab\s+ci\b/i] },
  { label: 'Jenkins', category: 'tool', domain: 'Cloud & DevOps', patterns: [/\bjenkins\b/i] },
  { label: 'CircleCI', category: 'tool', domain: 'Cloud & DevOps', patterns: [/\bcircleci\b/i, /\bbitbucket\b/i] },
  { label: 'Linux / Ubuntu / Debian / RHEL', category: 'tool', domain: 'Cloud & DevOps', patterns: [/\blinux\b/i, /\bubuntu\b/i, /\bdebian\b/i, /\brhel\b/i, /\bred\s+hat\b/i, /\barch\s+linux\b/i, /\bunix\b/i, /\bsystemd\b/i] },
  { label: 'Nginx', category: 'tool', domain: 'Cloud & DevOps', patterns: [/\bnginx\b/i] },
  { label: 'Envoy', category: 'tool', domain: 'Cloud & DevOps', patterns: [/\benvoy\b/i] },
  { label: 'HAProxy', category: 'tool', domain: 'Cloud & DevOps', patterns: [/\bhaproxy\b/i] },
  { label: 'Traefik', category: 'tool', domain: 'Cloud & DevOps', patterns: [/\btraefik\b/i] },
  { label: 'Caddy', category: 'tool', domain: 'Cloud & DevOps', patterns: [/\bcaddy\b/i] },
  { label: 'Prometheus', category: 'tool', domain: 'Cloud & DevOps', patterns: [/\bprometheus\b/i] },
  { label: 'Grafana', category: 'tool', domain: 'Cloud & DevOps', patterns: [/\bgrafana\b/i] },
  { label: 'Datadog', category: 'tool', domain: 'Cloud & DevOps', patterns: [/\bdatadog\b/i] },
  { label: 'OpenTelemetry', category: 'tool', domain: 'Cloud & DevOps', patterns: [/\bopentelemetry\b/i] },
  { label: 'Sentry', category: 'tool', domain: 'Cloud & DevOps', patterns: [/\bsentry\b/i, /\bnew\s+relic\b/i, /\bdynatrace\b/i] },
  { label: 'ELK Stack', category: 'tool', domain: 'Cloud & DevOps', patterns: [/\belk\s+stack\b/i] },
  { label: 'Splunk', category: 'tool', domain: 'Security Tools', patterns: [/\bsplunk\b/i] },
  { label: 'CrowdStrike', category: 'tool', domain: 'Security Tools', patterns: [/\bcrowdstrike\b/i] },
  { label: 'Wireshark', category: 'tool', domain: 'Security Tools', patterns: [/\bwireshark\b/i] },
  { label: 'Burp Suite', category: 'tool', domain: 'Security Tools', patterns: [/\bburp\s+suite\b/i] },
  { label: 'Metasploit', category: 'tool', domain: 'Security Tools', patterns: [/\bmetasploit\b/i] },
  { label: 'Roblox Studio', category: 'tool', domain: 'Game & Creative Suites', patterns: [/\broblox\s+studio\b/i, /\broblox\b/i, /\brojo\b/i, /\bwally\b/i] },
  { label: 'Unity Engine', category: 'tool', domain: 'Game & Creative Suites', patterns: [/\bunity\s*(?:3d|2d|engine|editor|6)?\b(?!\s+(?:point|in\s+diversity|health))/i] },
  { label: 'Unreal Engine (UE4 / UE5)', category: 'tool', domain: 'Game & Creative Suites', patterns: [/\bunreal\s+engine\b/i, /\bue4\b/i, /\bue5\b/i, /\bniagara\s+vfx\b/i] },
  { label: 'Godot Engine', category: 'tool', domain: 'Game & Creative Suites', patterns: [/\bgodot\b/i, /\bgdscript\b/i] },
  { label: 'Blender', category: 'tool', domain: 'Game & Creative Suites', patterns: [/\bblender\b/i] },
  { label: 'Maya', category: 'tool', domain: 'Game & Creative Suites', patterns: [/\bautodesk\s+maya\b/i] },
  { label: '3ds Max', category: 'tool', domain: 'Game & Creative Suites', patterns: [/\b3ds\s+max\b/i] },
  { label: 'ZBrush', category: 'tool', domain: 'Game & Creative Suites', patterns: [/\bzbrush\b/i] },
  { label: 'Substance Painter', category: 'tool', domain: 'Game & Creative Suites', patterns: [/\bsubstance\s+(?:painter|designer)\b/i] },
  { label: 'Houdini', category: 'tool', domain: 'Game & Creative Suites', patterns: [/\bhoudini\b/i, /\blive2d\b/i, /\bspine\s+2d\b/i] },
  { label: 'Figma', category: 'tool', domain: 'Game & Creative Suites', patterns: [/\bfigma\b/i] },
  { label: 'Sketch', category: 'tool', domain: 'Game & Creative Suites', patterns: [/\bsketch\s+app\b/i] },
  { label: 'Framer', category: 'tool', domain: 'Game & Creative Suites', patterns: [/\bframer\b/i] },
  { label: 'Miro', category: 'tool', domain: 'Game & Creative Suites', patterns: [/\bmiro\b/i] },
  { label: 'Storybook', category: 'tool', domain: 'Game & Creative Suites', patterns: [/\bstorybook\b/i] },
  { label: 'Photoshop', category: 'tool', domain: 'Game & Creative Suites', patterns: [/\bphotoshop\b/i] },
  { label: 'Illustrator', category: 'tool', domain: 'Game & Creative Suites', patterns: [/\billustrator\b/i] },
  { label: 'Premiere Pro', category: 'tool', domain: 'Game & Creative Suites', patterns: [/\bpremiere\s+pro\b/i] },
  { label: 'After Effects', category: 'tool', domain: 'Game & Creative Suites', patterns: [/\bafter\s+effects\b/i] },
  { label: 'DaVinci Resolve', category: 'tool', domain: 'Game & Creative Suites', patterns: [/\bdavinci\s+resolve\b/i, /\badobe\s+creative\s+(?:cloud|suite)\b/i] },
  { label: 'AutoCAD', category: 'tool', domain: 'Engineering Tools', patterns: [/\bautocad\b/i] },
  { label: 'SolidWorks', category: 'tool', domain: 'Engineering Tools', patterns: [/\bsolidworks\b/i] },
  { label: 'Fusion 360', category: 'tool', domain: 'Engineering Tools', patterns: [/\bfusion\s*360\b/i] },
  { label: 'Revit', category: 'tool', domain: 'Engineering Tools', patterns: [/\brevit\b/i, /\bcatia\b/i, /\bcreo\b/i] },
  { label: 'Ansys', category: 'tool', domain: 'Engineering Tools', patterns: [/\bansys\b/i] },
  { label: 'KiCad', category: 'tool', domain: 'Engineering Tools', patterns: [/\bkicad\b/i, /\baltium\b/i] },
  { label: 'ROS / ROS2', category: 'tool', domain: 'Engineering Tools', patterns: [/\bros\s*2?\b/i, /\brobot\s+operating\s+system\b/i] },
  { label: 'Gazebo', category: 'tool', domain: 'Engineering Tools', patterns: [/\bgazebo\b/i] },
  { label: 'Isaac Sim', category: 'tool', domain: 'Engineering Tools', patterns: [/\bisaac\s+sim\b/i] },
  { label: 'Arduino / ESP32 / STM32', category: 'tool', domain: 'Engineering Tools', patterns: [/\barduino\b/i, /\besp32\b/i, /\bstm32\b/i, /\braspberry\s+pi\b/i] },
  { label: 'Jira', category: 'tool', domain: 'Enterprise Platforms', patterns: [/\bjira\b/i] },
  { label: 'Confluence', category: 'tool', domain: 'Enterprise Platforms', patterns: [/\bconfluence\b/i] },
  { label: 'Linear', category: 'tool', domain: 'Enterprise Platforms', patterns: [/\blinear\b(?!\s+(?:algebra|regression|programming|interpolation))/i] },
  { label: 'Notion', category: 'tool', domain: 'Enterprise Platforms', patterns: [/\bnotion\b/i] },
  { label: 'Asana', category: 'tool', domain: 'Enterprise Platforms', patterns: [/\basana\b/i, /\btrello\b/i, /\bmonday\.com\b/i] },
  { label: 'Salesforce', category: 'tool', domain: 'Enterprise Platforms', patterns: [/\bsalesforce\b/i] },
  { label: 'HubSpot', category: 'tool', domain: 'Enterprise Platforms', patterns: [/\bhubspot\b/i, /\bpipedrive\b/i, /\bzoho\s+crm\b/i] },
  { label: 'Dynamics 365', category: 'tool', domain: 'Enterprise Platforms', patterns: [/\bdynamics\s+365\b/i, /\bmarketo\b/i, /\bbraze\b/i] },
  { label: 'Google Analytics (GA4)', category: 'tool', domain: 'Enterprise Platforms', patterns: [/\bgoogle\s+analytics\b/i, /\bga4\b/i, /\bahrefs\b/i, /\bsemrush\b/i] },
  { label: 'SAP', category: 'tool', domain: 'Enterprise Platforms', patterns: [/\bsap\s*(?:s\/4hana|erp|fico)?\b/i] },
  { label: 'NetSuite', category: 'tool', domain: 'Enterprise Platforms', patterns: [/\bnetsuite\b/i] },
  { label: 'Workday', category: 'tool', domain: 'Enterprise Platforms', patterns: [/\bworkday\b/i] },
  { label: 'ServiceNow', category: 'tool', domain: 'Enterprise Platforms', patterns: [/\bservicenow\b/i] },
  { label: 'Zendesk', category: 'tool', domain: 'Enterprise Platforms', patterns: [/\bzendesk\b/i, /\bintercom\b/i, /\bquickbooks\b/i, /\bxero\b/i] },
  { label: 'Epic EHR', category: 'tool', domain: 'Enterprise Platforms', patterns: [/\bepic\s+(?:ehr|emr|systems?)\b/i] },
  { label: 'Cerner', category: 'tool', domain: 'Enterprise Platforms', patterns: [/\bcerner\b/i, /\bmeditech\b/i, /\behr\b/i, /\bemr\b/i, /\bgreenhouse\b/i, /\bbamboohr\b/i] },

  // Multi-World Tactical Terminals & Relics
  { label: 'PRTS / Shittim Chest / HDD / Pangu Terminals', category: 'tool', domain: 'Multi-World Systems', patterns: [/\bprts\b/i, /\bshittim\s+chest\b/i, /\bhdd\s+synchronization\b/i, /\bpangu\s+terminal\b/i, /\btethys\s+system\b/i] },
  { label: 'Spiritron / Klein Coffin & Simulated Universe', category: 'tool', domain: 'Multi-World Systems', patterns: [/\bklein\s+coffin\b/i, /\bsimulated\s+universe\b/i, /\bgravitas\s+reactor\b/i, /\bevoker\b/i, /\bstarlink\s+cards\b/i] },

  // ═══════════════════════════════════════════════════════════════════════════
  // 3. CERTIFICATIONS, LICENSES & CLEARANCES (category: 'certification')
  // ═══════════════════════════════════════════════════════════════════════════
  { label: 'AWS Certified (Architect / DevOps / ML)', category: 'certification', domain: 'Cloud & IT Certs', patterns: [/\baws\s+certified\b/i, /\bsolutions\s+architect\s+(?:associate|professional)\b/i] },
  { label: 'Google Cloud Certified', category: 'certification', domain: 'Cloud & IT Certs', patterns: [/\bgoogle\s+cloud\s+certified\b/i, /\bprofessional\s+cloud\s+architect\b/i, /\bprofessional\s+data\s+engineer\b/i] },
  { label: 'Microsoft Certified: Azure', category: 'certification', domain: 'Cloud & IT Certs', patterns: [/\bmicrosoft\s+certified\b/i, /\baz-\d{3}\b/i, /\bdp-\d{3}\b/i, /\bai-\d{3}\b/i] },
  { label: 'CKA / CKAD / CKS (Kubernetes Certified)', category: 'certification', domain: 'Cloud & IT Certs', patterns: [/\bcka\b/i, /\bckad\b/i, /\bcks\b/i, /\bcertified\s+kubernetes\b/i] },
  { label: 'HashiCorp Certified: Terraform', category: 'certification', domain: 'Cloud & IT Certs', patterns: [/\bterraform\s+associate\b/i, /\bhashicorp\s+certified\b/i] },
  { label: 'Cisco CCNA / CCNP / CCIE', category: 'certification', domain: 'Cloud & IT Certs', patterns: [/\bccna\b/i, /\bccnp\b/i, /\bccie\b/i] },
  { label: 'Red Hat Certified (RHCSA / RHCE)', category: 'certification', domain: 'Cloud & IT Certs', patterns: [/\brhcsa\b/i, /\brhce\b/i, /\bred\s+hat\s+certified\b/i] },
  { label: 'CISSP / CISM / CISA', category: 'certification', domain: 'Security Certs', patterns: [/\bcissp\b/i, /\bcism\b/i, /\bcisa\b/i, /\bccsp\b/i] },
  { label: 'CompTIA (Security+ / Network+ / A+ / CySA+)', category: 'certification', domain: 'Security Certs', patterns: [/\bcomptia\b/i, symRx('security\\+'), symRx('network\\+'), symRx('cysa\\+'), symRx('pentest\\+')] },
  { label: 'OSCP / CEH / GIAC / GPEN', category: 'certification', domain: 'Security Certs', patterns: [/\boscp\b/i, /\bcertified\s+ethical\s+hacker\b/i, /\bceh\b/i, /\bgiac\b/i, /\bgpen\b/i, /\bgcih\b/i] },
  { label: 'CIPP / CIPM (Data Privacy Certified)', category: 'certification', domain: 'Security Certs', patterns: [/\bcipp(?:\/[eua])?\b/i, /\bcipm\b/i] },
  { label: 'PMP / CAPM / PRINCE2', category: 'certification', domain: 'Project & Agile Certs', patterns: [/\bpmp\b/i, /\bproject\s+management\s+professional\b/i, /\bcapm\b/i, /\bprince2\b/i] },
  { label: 'Certified ScrumMaster (CSM / PSM / SAFe)', category: 'certification', domain: 'Project & Agile Certs', patterns: [/\bcertified\s+scrum\s*master\b/i, /\bcsm\b/i, /\bpsm\s*(?:i|ii|1|2)\b/i, /\bsafe\s+agilist\b/i, /\bcspo\b/i] },
  { label: 'Lean Six Sigma (Yellow / Green / Black Belt)', category: 'certification', domain: 'Project & Agile Certs', patterns: [/\bsix\s+sigma\s+(?:yellow|green|black)\s+belt\b/i, /\bcssgb\b/i, /\bcssbb\b/i] },
  { label: 'ITIL Foundation / v4 Certified', category: 'certification', domain: 'Project & Agile Certs', patterns: [/\bitil\s*(?:v?[34]|foundation|certified)?\b/i] },
  { label: 'CPA / ACCA / CA (Chartered / Public Accountant)', category: 'certification', domain: 'Finance & HR Certs', patterns: [/\bcpa\b/i, /\bacca\b/i, /\bchartered\s+accountant\b/i, /\bcma\b/i] },
  { label: 'CFA / FRM / CAIA', category: 'certification', domain: 'Finance & HR Certs', patterns: [/\bcfa\b/i, /\bchartered\s+financial\s+analyst\b/i, /\bfrm\b/i, /\bcaia\b/i] },
  { label: 'FINRA Series 7 / 63 / 65 / 79', category: 'certification', domain: 'Finance & HR Certs', patterns: [/\bseries\s+(?:6|7|24|63|65|66|79)\b/i, /\bfinra\b/i] },
  { label: 'SHRM-CP / SHRM-SCP / PHR / SPHR', category: 'certification', domain: 'Finance & HR Certs', patterns: [/\bshrm[- ](?:cp|scp)\b/i, /\bs?phr\b/i] },
  { label: 'Bar Admission / Licensed Attorney (JD)', category: 'certification', domain: 'Finance & HR Certs', patterns: [/\bbar\s+admission\b/i, /\bactive\s+bar\s+member/i, /\blicensed\s+attorney\b/i, /\bjuris\s+doctor\b/i] },
  { label: 'Registered Nurse (RN / BSN / NP) / Medical License', category: 'certification', domain: 'Clinical & Safety Certs', patterns: [/\bregistered\s+nurse\b/i, /\bbsn\b/i, /\bnurse\s+practitioner\b/i, /\bboard[- ]certified\s+physician\b/i, /\blicensed\s+pharmacist\b/i] },
  { label: 'BLS / ACLS / PALS / CPR / First Aid', category: 'certification', domain: 'Clinical & Safety Certs', patterns: [/\bbls\b/i, /\bacls\b/i, /\bpals\b/i, /\bcpr\s+certified\b/i, /\bfirst\s+aid\s+certified\b/i, /\bemt\b/i] },
  { label: 'Professional Engineer (PE / Ir. / BEM)', category: 'certification', domain: 'Clinical & Safety Certs', patterns: [/\bprofessional\s+engineer\b/i, /\bpe\s+licens(?:e|ed)\b/i, /\bfe\/eit\b/i, /\bboard\s+of\s+engineers\b/i] },
  { label: 'OSHA 10 / 30 / NEBOSH / Safety Officer', category: 'certification', domain: 'Clinical & Safety Certs', patterns: [/\bosha\s*(?:10|30)?\b/i, /\bnebosh\b/i, /\bhazwoper\b/i, /\bniock\b/i, /\bdosh\b/i] },
  { label: 'CDL / Forklift / Heavy Operator License', category: 'certification', domain: 'Clinical & Safety Certs', patterns: [/\bcdl(?:\s+class\s+[abc])?\b/i, /\bcommercial\s+driver'?s?\s+license\b/i, /\bforklift\s+certif/i] },
  { label: 'Guild, Tactical & Sovereign Field Licenses', category: 'certification', domain: 'Multi-World Credentials', patterns: [/\bgliding\s+license\b/i, /\bb\.r\.i\.e\.f\..*license\b/i, /\btrainer\s+licensing\s+examination\b/i, /\bsilver\s+merit\s+order\b/i, /\bfixer\s+association\b/i] },

  // ═══════════════════════════════════════════════════════════════════════════
  // 4. ARCHITECTURE, METHODOLOGIES & EXPERIENCE DOMAINS (category: 'methodology')
  // ═══════════════════════════════════════════════════════════════════════════
  { label: 'Full-Stack Engineering', category: 'methodology', domain: 'System Architecture', patterns: [/\bfull[- ]stack\b/i] },
  { label: 'Distributed Systems & Microservices', category: 'methodology', domain: 'System Architecture', patterns: [/\bdistributed\s+system(?:s)?\b/i, /\bmicroservices?\b/i, /\bservice[- ]oriented\s+architecture\b/i, /\bservice\s+mesh\b/i] },
  { label: 'Event-Driven & Reactive Architecture', category: 'methodology', domain: 'System Architecture', patterns: [/\bevent[- ]driven\b/i, /\bcqrs\b/i, /\bevent\s+sourcing\b/i, /\bpub\/sub\b/i, /\bmessage[- ]driven\b/i] },
  { label: 'Real-Time & Low-Latency Systems', category: 'methodology', domain: 'System Architecture', patterns: [/\breal[- ]time\b/i, /\blow[- ]latency\b/i, /\bhigh[- ]throughput\b/i, /\bsub[- ]millisecond\b/i] },
  { label: 'State Synchronization & Multiplayer Architecture', category: 'methodology', domain: 'System Architecture', patterns: [/\bstate\s+synchronization\b/i, /\bmultiplayer\b/i, /\bcrdt(?:s)?\b/i, /\boperational\s+transform/i, /\bdeterministic\s+simulation\b/i] },
  { label: 'State Machines, DAGs & Workflow Orchestration', category: 'methodology', domain: 'System Architecture', patterns: [/\bstate\s+machine(?:s)?\b/i, /\bfsm\b/i, /\bdag(?:s)?\b/i, /\bdirected\s+acyclic\s+graph/i, /\borchestrat(?:ion|e)\b/i, /\btemporal\.io\b/i] },
  { label: 'High Availability, Fault Tolerance & Disaster Recovery', category: 'methodology', domain: 'System Architecture', patterns: [/\bhigh[- ]availability\b/i, /\bfault[- ]toleran(?:t|ce)\b/i, /\bdisaster\s+recovery\b/i, /\bmulti[- ]region\b/i, /\b99\.9+\s*%\b/i, /\bsla(?:s)?\b/i, /\bslo(?:s)?\b/i] },
  { label: 'Performance Profiling & Optimization', category: 'methodology', domain: 'System Architecture', patterns: [/\bperformance\s+(?:optimization|tuning|profiling)\b/i, /\blayout\s+optimization\b/i, /\bmemory\s+profiling\b/i, /\bbottleneck\s+analysis\b/i, /\bcaching\s+strateg/i] },
  { label: 'Scalability & Cloud-Native Architecture', category: 'methodology', domain: 'System Architecture', patterns: [/\bcloud[- ]native\b/i, /\bhorizontal\s+scal(?:ing|ability)\b/i, /\bserverless\b/i, /\bmulti[- ]tenant\b/i, /\bsystem(?:s)?\s+design\b/i] },
  { label: 'Domain-Driven Design (DDD) & Clean Architecture', category: 'methodology', domain: 'System Architecture', patterns: [/\bdomain[- ]driven\s+design\b/i, /\bclean\s+architecture\b/i, /\bhexagonal\s+architecture\b/i, /\bsolid\s+principles\b/i, /\bdesign\s+patterns\b/i] },
  { label: 'Legacy Modernization, Migration & Refactoring', category: 'methodology', domain: 'Engineering Delivery', patterns: [/\blegacy\s+(?:migration|modernization|systems?)\b/i, /\blarge[- ]scale\s+refactoring\b/i, /\btechnical\s+debt\b/i, /\bmonolith\s+to\s+microservices\b/i] },
  { label: 'Greenfield / 0-to-1 Product Engineering', category: 'methodology', domain: 'Engineering Delivery', patterns: [/\bgreen[- ]?field\b/i, /\b0[- ]to[- ]1\b/i, /\bzero[- ]to[- ]one\b/i, /\bmvp\s+development\b/i, /\brapid\s+prototyping\b/i] },
  { label: 'CI/CD, GitOps & Release Automation', category: 'methodology', domain: 'Engineering Delivery', patterns: [symRx('ci\\/cd'), /\bcontinuous\s+(?:integration|delivery|deployment)\b/i, /\bgitops\b/i, /\bblue[- ]green\s+deployment\b/i, /\bcanary\s+release/i, /\bfeature\s+flags?\b/i] },
  { label: 'DevOps, DevSecOps & SRE', category: 'methodology', domain: 'Engineering Delivery', patterns: [/\bdevops\b/i, /\bdevsecops\b/i, /\bsite\s+reliability\s+engineering\b/i, /\bsre\b/i, /\bon[- ]call\s+rotation\b/i, /\bchaos\s+engineering\b/i, /\bfinops\b/i] },
  { label: 'Test-Driven & Behavior-Driven Development (TDD / BDD)', category: 'methodology', domain: 'Engineering Delivery', patterns: [/\btdd\b/i, /\btest[- ]driven\s+development\b/i, /\bbdd\b/i, /\bbehavior[- ]driven\s+development\b/i, /\bshift[- ]left\b/i] },
  { label: 'Code Review, Engineering Standards & Open Source', category: 'methodology', domain: 'Engineering Delivery', patterns: [/\bcode\s+review(?:s)?\b/i, /\bopen[- ]source\b/i, /\brfc(?:s)?\b/i, /\barchitecture\s+decision\s+record/i] },
  { label: 'Agile, Scrum & Kanban Delivery', category: 'methodology', domain: 'Process & Delivery', patterns: [/\bagile\b/i, /\bscrum\b/i, /\bkanban\b/i, /\bsprint\s+planning\b/i, /\bbacklog\s+grooming\b/i, /\bretrospective(?:s)?\b/i] },
  { label: 'Waterfall, SDLC & Enterprise Program Management', category: 'methodology', domain: 'Process & Delivery', patterns: [/\bsdlc\b/i, /\bsoftware\s+development\s+life\s*cycle\b/i, /\bwaterfall\b/i, /\bprogram\s+management\b/i, /\bpmo\b/i, /\bgantt\b/i] },
  { label: 'Product Discovery, Roadmapping & OKRs / KPIs', category: 'methodology', domain: 'Process & Delivery', patterns: [/\bproduct\s+roadmap(?:ping|s)?\b/i, /\bokr(?:s)?\b/i, /\bkpi(?:s)?\b/i, /\bproduct[- ]led\s+growth\b/i, /\bplg\b/i, /\bdesign\s+thinking\b/i, /\bjobs[- ]to[- ]be[- ]done\b/i] },
  { label: 'Lean Manufacturing, Kaizen & Continuous Improvement', category: 'methodology', domain: 'Process & Delivery', patterns: [/\blean\s+manufacturing\b/i, /\bkaizen\b/i, /\b5s\b/i, /\bcontinuous\s+improvement\b/i, /\bvalue\s+stream\s+mapping\b/i, /\broot\s+cause\s+corrective\s+action\b/i] },
  { label: 'SOC 2, ISO 27001, NIST & FedRAMP Governance', category: 'methodology', domain: 'Compliance & Governance', patterns: [/\bsoc\s*2\b/i, /\biso\s*27001\b/i, /\bnist\b/i, /\bfedramp\b/i, /\biso\s*9001\b/i, /\bgrc\b/i] },
  { label: 'GDPR, CCPA, PDPA & Data Privacy Compliance', category: 'methodology', domain: 'Compliance & Governance', patterns: [/\bgdpr\b/i, /\bccpa\b/i, /\bpdpa\b/i, /\bdata\s+privacy\b/i, /\bpii\s+protection\b/i] },
  { label: 'HIPAA, PCI-DSS, SOX & Regulated Environments', category: 'methodology', domain: 'Compliance & Governance', patterns: [/\bhipaa\b/i, /\bpci[- ]dss\b/i, /\bsarbanes[- ]oxley\b/i, /\bsox\s+compliance\b/i, /\bgxp\b/i, /\bfda\s+21\s+cfr\b/i] },
  { label: 'Go-To-Market (GTM), P&L Ownership & B2B SaaS Scale', category: 'methodology', domain: 'Business & Scale', patterns: [/\bgo[- ]to[- ]market\b/i, /\bgtm\b/i, symRx('p&l'), /\bprofit\s+and\s+loss\b/i, /\bb2b\s+saas\b/i, /\benterprise\s+saas\b/i] },

  // ═══════════════════════════════════════════════════════════════════════════
  // 5. LEADERSHIP & PEOPLE DEVELOPMENT (category: 'leadership')
  // ═══════════════════════════════════════════════════════════════════════════
  { label: 'Team Leadership & Technical Direction', category: 'leadership', domain: 'Leadership', patterns: [/\bteam\s+lead(?:er|ership)?\b/i, /\bfield\s+leader\b/i, /\btechnical\s+leadership\b/i, /\blead(?:ing)?\s+(?:a\s+team|engineers|developers|cross[- ]functional|endfield|elite)\b/i, /\bservant\s+leadership\b/i] },
  { label: 'People Management, Hiring & Org Building', category: 'leadership', domain: 'Leadership', patterns: [/\bpeople\s+management\b/i, /\bdirect\s+reports\b/i, /\bperformance\s+reviews?\b/i, /\bhiring\s+and\s+(?:onboarding|retaining)\b/i, /\bteam\s+building\b/i] },
  { label: 'Coaching, Mentorship & Talent Growth', category: 'leadership', domain: 'Leadership', patterns: [/\bmentor(?:ing|ship)?\b/i, /\bcoach(?:ing)?\b/i, /\bgrowing\s+junior\b/i, /\buplevel(?:ing)?\b/i] },
  { label: 'Delegation & Empowerment', category: 'leadership', domain: 'Leadership', patterns: [/\bdelegat(?:ion|ing)\b/i, /\bempower(?:ing)?\s+teams?\b/i] },
  { label: 'Change Management & Organizational Alignment', category: 'leadership', domain: 'Leadership', patterns: [/\bchange\s+management\b/i, /\borganizational\s+alignment\b/i, /\bdriving\s+adoption\b/i, /\bculture\s+carrier\b/i] },

  // ═══════════════════════════════════════════════════════════════════════════
  // 6. COLLABORATION, TEAMWORK & EQ (category: 'collaboration')
  // ═══════════════════════════════════════════════════════════════════════════
  { label: 'Cross-Functional Collaboration', category: 'collaboration', domain: 'Collaboration', patterns: [/\bcross[- ]functional\b/i, /\binterdisciplinary\b/i, /\bcollaborat(?:ive|ion)\b/i, /\bteam\s+player\b/i, /\bmulti-faction\b/i] },
  { label: 'Stakeholder Management & Alignment', category: 'collaboration', domain: 'Collaboration', patterns: [/\bstakeholder\s+(?:management|alignment|engagement)\b/i, /\bmanaging\s+expectations\b/i, /\bconsensus\s+building\b/i] },
  { label: 'Conflict Resolution & Mediation', category: 'collaboration', domain: 'Collaboration', patterns: [/\bconflict\s+resolution\b/i, /\bde[- ]escalat(?:e|ion|ing)\b/i, /\bmediation\b/i] },
  { label: 'Emotional Intelligence (EQ) & Empathy', category: 'collaboration', domain: 'Collaboration', patterns: [/\bemotional\s+intelligence\b/i, /\bempath(?:y|etic)\b/i, /\binterpersonal\s+(?:skills|compatibility)\b/i, /\bpsychological\s+safety\b/i, /\brapport\b/i, /\bsocial\s+links?\b/i] },
  { label: 'Async, Remote & Distributed Collaboration', category: 'collaboration', domain: 'Collaboration', patterns: [/\basynchronous\s+communication\b/i, /\bdistributed\s+team(?:s)?\b/i, /\bglobal\s+teams?\b/i, /\bacross\s+time\s*zones\b/i] },
  { label: 'Cultural Competence & Inclusion', category: 'collaboration', domain: 'Collaboration', patterns: [/\bcultural\s+(?:competence|sensitivity|awareness)\b/i, /\bdiverse\s+(?:teams?|backgrounds?|races)\b/i, /\binclusive\b/i] },

  // ═══════════════════════════════════════════════════════════════════════════
  // 7. ANALYTICAL, COGNITIVE & STRATEGIC THINKING (category: 'cognitive')
  // ═══════════════════════════════════════════════════════════════════════════
  { label: 'Critical Thinking & Analytical Reasoning', category: 'cognitive', domain: 'Analytical & Cognitive', patterns: [/\bcritical\s+thinking\b/i, /\banalytical\s+(?:thinking|skills|mindset|problem[- ]solving|deduction)\b/i, /\bfirst[- ]principles\b/i] },
  { label: 'Complex Problem Solving & Troubleshooting', category: 'cognitive', domain: 'Analytical & Cognitive', patterns: [/\bproblem[- ]solv(?:ing|er)\b/i, /\btroubleshooting\b/i, /\broot[- ]cause\s+analysis\b/i, /\bdebugging\s+complex\b/i] },
  { label: 'Systems & Strategic Thinking', category: 'cognitive', domain: 'Analytical & Cognitive', patterns: [/\bsystems\s+thinking\b/i, /\bstrategic\s+(?:thinking|planning|vision)\b/i, /\blong[- ]term\s+vision\b/i, /\bholistic\s+view\b/i] },
  { label: 'Data-Driven Decision Making & Judgment', category: 'cognitive', domain: 'Analytical & Cognitive', patterns: [/\bdata[- ]driven\s+decision/i, /\bsound\s+judgment\b/i, /\bdecision[- ]making\b/i, /\btrade[- ]off(?:s|\s+analysis)\b/i] },
  { label: 'Attention to Detail & Rigor', category: 'cognitive', domain: 'Analytical & Cognitive', patterns: [/\battention\s+to\s+detail\b/i, /\bdetail[- ]oriented\b/i, /\bmeticulous\b/i, /\bhigh\s+standards\b/i, /\bcraftsmanship\b/i] },

  // ═══════════════════════════════════════════════════════════════════════════
  // 8. EXECUTION, OWNERSHIP & WORK ETHIC (category: 'execution')
  // ═══════════════════════════════════════════════════════════════════════════
  { label: 'Extreme Ownership & End-to-End Accountability', category: 'execution', domain: 'Execution & Ownership', patterns: [/\bend[- ]to[- ]end\s+ownership\b/i, /\bextreme\s+ownership\b/i, /\baccountab(?:le|ility)\b/i, /\bstrong\s+sense\s+of\s+ownership\b/i, /\btake\s+ownership\b/i] },
  { label: 'Self-Starter, Autonomy & Proactivity', category: 'execution', domain: 'Execution & Ownership', patterns: [/\bself[- ](?:starter|motivated|directed)\b/i, /\bautonom(?:ous|ously|y)\b/i, /\bproactive\b/i, /\btake\s+initiative\b/i, /\bminimal\s+supervision\b/i] },
  { label: 'Time Management, Prioritization & Multitasking', category: 'execution', domain: 'Execution & Ownership', patterns: [/\btime\s+management\b/i, /\bprioritiz(?:e|ation|ing)\b/i, /\bcompeting\s+priorities\b/i, /\bmultitask(?:ing)?\b/i, /\borganizational\s+skills\b/i, /\btight\s+deadlines\b/i] },
  { label: 'Bias for Action, Velocity & Resourcefulness', category: 'execution', domain: 'Execution & Ownership', patterns: [/\bbias\s+for\s+action\b/i, /\bsense\s+of\s+urgency\b/i, /\bresourceful(?:ness)?\b/i, /\bscrappy\b/i, /\bresults[- ](?:driven|oriented)\b/i] },

  // ═══════════════════════════════════════════════════════════════════════════
  // 9. ADAPTABILITY, COMPOSURE & GROWTH (category: 'adaptability')
  // ═══════════════════════════════════════════════════════════════════════════
  { label: 'Adaptability & Navigating Ambiguity', category: 'adaptability', domain: 'Adaptability & Resilience', patterns: [/\badaptab(?:le|ility)\b/i, /\bambigu(?:ity|ous)\b/i, /\bfast[- ]paced\b/i, /\brapidly\s+changing\b/i, /\bwear\s+many\s+hats\b/i] },
  { label: 'Composure Under Pressure & Crisis Management', category: 'adaptability', domain: 'Adaptability & Resilience', patterns: [/\bunder\s+pressure\b/i, /\bcrisis\s+(?:management|control)\b/i, /\bcalm\s+under\s+fire\b/i, /\bresilien(?:ce|t)\b/i, /\bhigh[- ]stakes\b/i] },
  { label: 'Continuous Learning, Curiosity & Growth Mindset', category: 'adaptability', domain: 'Adaptability & Resilience', patterns: [/\bgrowth\s+mindset\b/i, /\bcontinuous\s+learn(?:ing|er)\b/i, /\bfast\s+learner\b/i, /\bquick\s+learner\b/i, /\bintellectual\s+curiosity\b/i, /\bcurious\b/i] },
  { label: 'Creativity, Innovation & Product Sense', category: 'adaptability', domain: 'Creativity & Commercial', patterns: [/\bproduct\s+sense\b/i, /\bproduct\s+intuition\b/i, /\bcreative\s+problem/i, /\binnovative\b/i, /\bout[- ]of[- ]the[- ]box\b/i, /\buser[- ]centric\b/i] },
  { label: 'Negotiation, Business Acumen & Customer Obsession', category: 'adaptability', domain: 'Creativity & Commercial', patterns: [/\bnegotiation\b/i, /\bbusiness\s+acumen\b/i, /\bcommercial\s+awareness\b/i, /\bcustomer[- ](?:obsessed|obsession|focused|first)\b/i, /\bclient[- ]facing\b/i] },
  { label: 'Professional Ethics, Integrity & Discretion', category: 'adaptability', domain: 'Creativity & Commercial', patterns: [/\bhigh\s+integrity\b/i, /\bethical\s+judgment\b/i, /\bconfidentiality\b/i, /\bdiscretion\b/i, /\btrustworth(?:y|iness)\b/i] },

  // ═══════════════════════════════════════════════════════════════════════════
  // 10. WRITTEN COMMUNICATION & DOCUMENTATION (category: 'written_communication')
  // ═══════════════════════════════════════════════════════════════════════════
  { label: 'Written Communication', category: 'written_communication', domain: 'Written', patterns: [/\bwritten\s+(?:communication|reports?)\b/i, /\bclear\s+communicator\b/i, /\barticulate\b/i] },
  { label: 'Technical Writing & Field Reporting', category: 'written_communication', domain: 'Written', patterns: [/\btechnical\s+writing\b/i, /\bfield\s+reports?\b/i, /\bcase\s+dossiers?\b/i] },
  { label: 'API & System Documentation', category: 'written_communication', domain: 'Written', patterns: [/\bapi\s+documentation\b/i, /\bdocs[- ]as[- ]code\b/i, /\bknowledge\s+base\b/i] },
  { label: 'Copywriting', category: 'written_communication', domain: 'Written', patterns: [/\bcopywriting\b/i] },
  { label: 'Content Strategy & Localization', category: 'written_communication', domain: 'Written', patterns: [/\bcontent\s+strategy\b/i, /\beditorial\s+planning\b/i, /\blocalization\b/i, /\btranscreation\b/i] },

  // ═══════════════════════════════════════════════════════════════════════════
  // 11. VERBAL COMMUNICATION & PRESENTATION (category: 'verbal_communication')
  // ═══════════════════════════════════════════════════════════════════════════
  { label: 'Verbal Communication', category: 'verbal_communication', domain: 'Verbal', patterns: [/\bverbal\s+communication\b/i, /\bcommunication\s+skills\b/i, /\btactical\s+callouts?\b/i] },
  { label: 'Executive & Public Presentation', category: 'verbal_communication', domain: 'Verbal', patterns: [/\bpublic\s+speaking\b/i, /\bpresentation\s+skills\b/i, /\bexecutive\s+presence\b/i, /\bc[- ]level\s+communication/i, /\bboard[- ]level\b/i] },
  { label: 'Storytelling', category: 'verbal_communication', domain: 'Verbal', patterns: [/\bnon[- ]technical\s+(?:stakeholders?|audiences?)\b/i, /\bdata\s+storytelling\b/i, /\bstorytelling\b/i, /\btranslate\s+complex\b/i] },
  { label: 'Active Listening & Constructive Feedback', category: 'verbal_communication', domain: 'Verbal', patterns: [/\bactive\s+listening\b/i, /\bconstructive\s+feedback\b/i, /\bcandid\s+feedback\b/i, /\breceptive\s+to\s+feedback\b/i] },
  { label: 'Persuasion, Influence & Diplomacy', category: 'verbal_communication', domain: 'Verbal', patterns: [/\binfluence\s+without\s+authority\b/i, /\bpersuasi(?:on|ve)\b/i, /\bdiploma(?:cy|tic)\b/i, /\btactful\b/i] },

  // ═══════════════════════════════════════════════════════════════════════════
  // 12. SPOKEN & SIGN LANGUAGES (category: 'language')
  // ═══════════════════════════════════════════════════════════════════════════
  { label: 'Bilingual / Multilingual Fluency', category: 'language', domain: 'Languages', patterns: [/\bbilingual\b/i, /\bmultilingual\b/i, /\btrilingual\b/i, /\blinguistic\s+resonance\b/i] },
  { label: 'English', category: 'language', domain: 'Languages', patterns: [/\b(?:fluent|proficient|native|business|written|spoken)\s+(?:in\s+)?english\b/i, /\benglish\s+(?:fluency|proficiency|communication)\b/i, /\bielts\b/i, /\btoefl\b/i] },
  { label: 'Malay (Bahasa Melayu)', category: 'language', domain: 'Languages', patterns: [/\bbahasa\s+(?:melayu|malaysia)\b/i, /\bmalay\s+(?:language|fluency|speaker)\b/i, /\b(?:fluent|proficient|spoken|written)\s+(?:in\s+)?malay\b/i] },
  { label: 'Mandarin Chinese', category: 'language', domain: 'Languages', patterns: [/\bmandarin\b/i, /\bhsk\s*[456]\b/i, /\bsimplified\s+chinese\b/i, /\btraditional\s+chinese\b/i] },
  { label: 'Cantonese', category: 'language', domain: 'Languages', patterns: [/\bcantonese\b/i] },
  { label: 'Tamil', category: 'language', domain: 'Languages', patterns: [/\btamil\b/i] },
  { label: 'Japanese', category: 'language', domain: 'Languages', patterns: [/\bjapanese\s+(?:language|fluency|proficiency|speaker|n[123])\b/i, /\bjlpt\s*n?[1-5]\b/i, /\b(?:fluent|proficient|business|native)\s+(?:in\s+)?japanese\b/i] },
  { label: 'Korean', category: 'language', domain: 'Languages', patterns: [/\bkorean\s+(?:language|fluency|proficiency|speaker)\b/i, /\btopik\b/i, /\b(?:fluent|proficient|business|native)\s+(?:in\s+)?korean\b/i] },
  { label: 'Indonesian (Bahasa Indonesia)', category: 'language', domain: 'Languages', patterns: [/\bbahasa\s+indonesia\b/i, /\b(?:fluent|proficient|native)\s+(?:in\s+)?indonesian\b/i] },
  { label: 'Spanish', category: 'language', domain: 'Languages', patterns: [/\b(?:fluent|proficient|business|native|spoken)\s+(?:in\s+)?spanish\b/i, /\bspanish\s+(?:fluency|proficiency|speaker)\b/i] },
  { label: 'French', category: 'language', domain: 'Languages', patterns: [/\b(?:fluent|proficient|business|native|spoken)\s+(?:in\s+)?french\b/i, /\bfrench\s+(?:fluency|proficiency|speaker)\b/i, /\bdelf\b/i, /\bdalf\b/i] },
  { label: 'German', category: 'language', domain: 'Languages', patterns: [/\b(?:fluent|proficient|business|native|spoken)\s+(?:in\s+)?german\b/i, /\bgerman\s+(?:fluency|proficiency|speaker)\b/i] },
  { label: 'Arabic', category: 'language', domain: 'Languages', patterns: [/\b(?:fluent|proficient|business|native|spoken)\s+(?:in\s+)?arabic\b/i, /\barabic\s+(?:fluency|proficiency|speaker)\b/i] },
  { label: 'Hindi / Urdu', category: 'language', domain: 'Languages', patterns: [/\b(?:fluent|proficient|native|spoken)\s+(?:in\s+)?(?:hindi|urdu)\b/i, /\b(?:hindi|urdu)\s+(?:fluency|proficiency|speaker)\b/i] },
  { label: 'Vietnamese / Thai / Tagalog', category: 'language', domain: 'Languages', patterns: [/\b(?:fluent|proficient|native|spoken)\s+(?:in\s+)?(?:vietnamese|thai|tagalog|filipino)\b/i, /\b(?:vietnamese|thai|tagalog|filipino)\s+(?:fluency|proficiency|speaker)\b/i] },
  { label: 'Portuguese / Italian / Dutch / Russian', category: 'language', domain: 'Languages', patterns: [/\b(?:fluent|proficient|native|spoken)\s+(?:in\s+)?(?:portuguese|italian|dutch|russian)\b/i, /\b(?:portuguese|italian|dutch|russian)\s+(?:fluency|proficiency|speaker)\b/i] },
  { label: 'Sign Language (ASL / BIM / BSL)', category: 'language', domain: 'Languages', patterns: [/\bamerican\s+sign\s+language\b/i, /\bbahasa\s+isyarat\b/i, /\bsign\s+language\b/i] },
];

const LABEL_TO_CATEGORY_MAP: ReadonlyMap<string, CompetencyCategory> = new Map(
  COMPETENCY_TAXONOMY.map(item => [item.label.toLowerCase(), item.category]),
);

export function createEmptyCategorizedCompetencies(): CategorizedCompetencies {
  return {
    technical: [],
    tool: [],
    certification: [],
    methodology: [],
    leadership: [],
    collaboration: [],
    cognitive: [],
    execution: [],
    adaptability: [],
    written_communication: [],
    verbal_communication: [],
    language: [],
  };
}

function normalizeRequirementLevel(val: unknown): RequirementLevel {
  return val === 'preferred' || val === 'optional' ? val : 'required';
}

export function cloneCategorizedCompetencies(
  source?: Partial<CategorizedCompetencies> | null,
): CategorizedCompetencies {
  const empty = createEmptyCategorizedCompetencies();
  if (!source) return empty;

  for (const key of COMPETENCY_CATEGORY_ORDER) {
    const arr = source[key];
    if (Array.isArray(arr)) {
      const deduped = new Map<string, CompetencyItem>();
      for (const v of arr) {
        if (!v || typeof v.label !== 'string') continue;
        const trimmed = v.label.trim();
        if (!trimmed) continue;
        deduped.set(trimmed.toLowerCase(), {
          label: trimmed,
          requirement: normalizeRequirementLevel(v.requirement),
        });
      }
      empty[key] = Array.from(deduped.values());
    }
  }
  return empty;
}

export function flattenCategorizedItems(
  source?: Partial<CategorizedCompetencies> | null,
): CompetencyItem[] {
  if (!source) return [];
  const seen = new Set<string>();
  const out: CompetencyItem[] = [];

  for (const key of COMPETENCY_CATEGORY_ORDER) {
    const list = source[key];
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      if (!item || typeof item.label !== 'string') continue;
      const trimmed = item.label.trim();
      if (!trimmed) continue;
      const lower = trimmed.toLowerCase();
      if (seen.has(lower)) continue;
      seen.add(lower);
      out.push({
        label: trimmed,
        requirement: normalizeRequirementLevel(item.requirement),
      });
    }
  }
  return out;
}

export function flattenCategorizedLabels(
  source?: Partial<CategorizedCompetencies> | null,
): string[] {
  return flattenCategorizedItems(source).map(item => item.label);
}

export function countCategorizedCompetencies(
  source?: Partial<CategorizedCompetencies> | null,
): number {
  return flattenCategorizedItems(source).length;
}

export function hasAnyCategorizedCompetencies(
  source?: Partial<CategorizedCompetencies> | null,
): boolean {
  if (!source) return false;
  return COMPETENCY_CATEGORY_ORDER.some(
    key => Array.isArray(source[key]) && source[key]!.length > 0,
  );
}

export function getCompetencyCategoryByLabel(label: string): CompetencyCategory {
  return LABEL_TO_CATEGORY_MAP.get(label.trim().toLowerCase()) ?? 'technical';
}

export interface ExtractedCompetencyProfile {
  byCategory: CategorizedCompetencies;
  allLabels: string[];
  allItems: CompetencyItem[];
  totalCount: number;
}

export function extractCompetenciesFromText(text: string): ExtractedCompetencyProfile {
  const byCategory = createEmptyCategorizedCompetencies();
  if (!text || !text.trim()) {
    return { byCategory, allLabels: [], allItems: [], totalCount: 0 };
  }

  for (const def of COMPETENCY_TAXONOMY) {
    let matched = false;
    let matchIndex = -1;
    for (const rx of def.patterns) {
      const strMatch = text.match(rx);
      if (strMatch && strMatch.index !== undefined) {
        matched = true;
        matchIndex = strMatch.index;
        break;
      }
    }
    if (matched) {
      const req = getRequirementLevel(text, matchIndex);
      if (!byCategory[def.category].some(i => i.label === def.label)) {
        byCategory[def.category].push({ label: def.label, requirement: req });
      }
    }
  }

  const allItems = flattenCategorizedItems(byCategory);
  return {
    byCategory,
    allLabels: allItems.map(i => i.label),
    allItems,
    totalCount: allItems.length,
  };
}