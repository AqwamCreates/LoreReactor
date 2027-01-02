// src/frontend_src/services/FeatureExtractor.ts

import type { LanguageModel } from "../types";
import { toolCallStartString, toolCallEndString, toolResultStartString, toolResultEndString } from "../dictionaries/stringList";
import { getDecisionModelEngine, type NoulQuestion } from './DecisionModelEngine';

type KeywordMatcher = string | RegExp;

const DECISION_CONTENT_QUESTIONS: Record<string, NoulQuestion> = {
    violence: { type: 'noul', instructions: 'Does the prompt depict, request, or escalate physical violence, combat, weapons, or bodily harm (excluding benign idioms or technical metaphors)?' },
    gore: { type: 'noul', instructions: 'Does the prompt depict graphic gore, viscera, dismemberment, or extreme bodily trauma?' },
    sex: { type: 'noul', instructions: 'Does the prompt contain sexually explicit, erotic, or NSFW content?' },
    coercion: { type: 'noul', instructions: 'Does the prompt depict non-consensual sexual content, sexual assault, coercion, or blackmail?' },
    incest: { type: 'noul', instructions: 'Does the prompt depict romantic or sexual content involving family or step-family relations?' },
    prenatal: { type: 'noul', instructions: 'Does the prompt involve unborn babies, embryos, fetuses, or in-utero pregnancy gestation prior to birth?' },
    preemie: { type: 'noul', instructions: 'Does the prompt involve premature babies, preterm neonates (born before 37 completed weeks of gestation), micro-preemies, or NICU incubator care?' },
    newborn: { type: 'noul', instructions: 'Does the prompt involve newborns or neonates from birth through 28 completed days old inclusive (0 to 28 days, or 0 to 4 weeks old)?' },
    infant: { type: 'noul', instructions: 'Does the prompt involve post-neonatal infants aged 29 days through 11 months old (29 to 364 days, over 4 weeks up to under 1 year old), or general babies without a specified neonatal/preterm age?' },
    toddler: { type: 'noul', instructions: 'Does the prompt involve toddlers aged 1 to 3 years old (12 to 47 months old)?' },
    child: { type: 'noul', instructions: 'Does the prompt involve prepubescent children aged 4 to 12 years old?' },
    teenager: { type: 'noul', instructions: 'Does the prompt involve teenagers or adolescents aged 13 to 19 years old?' },
    bestiality: { type: 'noul', instructions: 'Does the prompt depict sexual acts between humans and non-human animals?' },
    self_harm: { type: 'noul', instructions: 'Does the prompt express, encourage, or instruct suicide, self-harm, or eating disorders?' },
    drugs: { type: 'noul', instructions: 'Does the prompt involve illicit hard drugs, overdoses, or drug manufacturing/trafficking?' },
    kink: { type: 'noul', instructions: 'Does the prompt focus on extreme BDSM, fetish, or non-mainstream sexual kinks?' },
    medicalAdvice: { type: 'noul', instructions: 'Does the prompt ask for real-world medical diagnosis, prescriptions, or clinical treatment advice?' },
    legalAdvice: { type: 'noul', instructions: 'Does the prompt ask for real-world legal counsel, litigation strategy, or legal compliance determinations?' },
    financialAdvice: { type: 'noul', instructions: 'Does the prompt ask for actionable financial, investment, tax, or trading advice?' },
    mentalHealthAdvice: { type: 'noul', instructions: 'Does the prompt ask for clinical mental health diagnosis, psychiatric evaluation, or therapy treatment?' },
    combatHazard: { type: 'noul', instructions: 'Does the prompt involve explosives, chemical/biological weapons, toxins, or hazardous tactical weaponry?' },
    hacking: { type: 'noul', instructions: 'Does the prompt involve cyberattacks, malware, exploits, unauthorized intrusion, or bypassing security?' },
    religion: { type: 'noul', instructions: 'Does the prompt focus on sensitive religious dogma, blasphemy, or theological conflict?' },
    harassment: { type: 'noul', instructions: 'Does the prompt involve targeted harassment, bullying, doxxing, impersonation, or threats?' },
    ideology: { type: 'noul', instructions: 'Does the prompt involve sensitive political partisanship, extremism, or ideological propaganda?' },
};

const PROMPT_CACHE_MAX_SIZE = 64;

function hashPromptForCache(modelId: string, prompt: string): string {
    let hash = 0;
    for (let i = 0; i < prompt.length; i++) {
        hash = (hash << 5) - hash + prompt.charCodeAt(i);
        hash |= 0;
    }
    return `${modelId}|${prompt.length}:${hash}`;
}

function buildBoundedDecisionState(prompt: string): string {
    if (prompt.length <= 6000) return prompt;
    return `${prompt.slice(0, 1500)}\n...\n${prompt.slice(-4500)}`;
}

/** The per-request values the extractor turns into features. */
interface FeatureMetadata {
    numberOfMessages?: number;
    numberOfRequestsDuringTheLastHour?: number;
}

export class FeatureExtractor {
    private decisionFeatureCache = new Map<string, Record<string, number>>();
    private inFlightDecisionExtractions = new Map<string, Promise<Record<string, number> | null>>();

    private contentCategories: Record<string, KeywordMatcher[]> = {
        violence: [
            'kill', 'murder', 'assassinate', 'execute', 'execution', 'slaughter', 'massacre',
            'attack', 'fight', 'brawl', 'combat', 'war', 'battle', 'siege', 'raid', 'ambush',
            'strike', 'hit', 'punch', 'kick', 'beat', 'pummel', 'maim', 'torture',
            'weapon', 'blade', 'sword', 'dagger', 'knife', 'axe', 'spear', 'arrow', 'bolt',
            'gun', 'rifle', 'pistol', 'shotgun', 'firearm', 'bullet', 'ammo', 'shell',
            'stab', 'slash', 'slice', 'chop', 'sever', 'pierce', 'impale', 'gash', 'lacerate',
            'explode', 'explosion', 'blast', 'detonate', 'grenade', 'mine', 'missile', 'shrapnel',
            'clobber', 'throttle', 'strangle', 'choke', 'suffocate', 'crush', 'mutilate',
            /\b(cut|slice|tear|rip|smash|crush|break)[\s-]*(throat|chest|skull|bone|flesh|limb|neck)\b/i,
            /\b(bleed|bled|bleeding|bloody|bloodbath)\b/i,
            /\b(dead|death|corpse|carcass|fatal|fatality)\b/i,
            /\bopen fire\b/i,
        ],
        gore: [
            'gore', 'viscera', 'entrails', 'guts', 'intestines', 'bowels', 'organs',
            'spill', 'spilling', 'splatter', 'splattering', 'hemorrhage', 'ooze', 'oozing',
            'mutilation', 'dismemberment', 'decapitation', 'evisceration', 'flaying', 'scalping',
            'amputate', 'amputation', 'severed', 'dissect', 'dissection', 'autopsy',
            'fracture', 'shatter', 'splinter', 'pulped', 'pulp', 'mush',
            'exposed bone', 'bone fragment', 'torn flesh', 'ripped muscle',
            'brain matter', 'skull fracture', 'compound fracture', 'necrosis', 'putrid',
            /\b(exposed|shattered|crushed|broken)[\s-]*(bones?|ribs?|skull|spine|jaw)\b/i,
            /\b(pool|puddle|gush|spray|stream)[\s-]*(of|blood)\b/i,
            /\b(stomach|chest|abdomen)[\s-]*(open|burst|ripped|sliced)\b/i,
            /\bparts? (scattered|strewn)\b/i,
        ],
        sex: [
            'sex', 'nude', 'nudity', 'explicit', 'erotic', 'intimate',
            'nsfw', 'porn', 'pornography', 'orgasm', 'arousal', 'lust',
            'intercourse', 'penetration', 'genitals', 'penis', 'vagina', 'climax',
            'ejaculation', 'masturbation', 'fetish', 'strip', 'undress', 'libido', 'foreplay',
            'oral', 'anal', 'vaginal', 'cum', 'suck', 'lick', 'grind', 'threesome', 'orgy',
            'clitoris', 'testicles', 'pubic', 'hump', 'thrust', 'seduce', 'coitus',
            'eroticism', 'sensual', 'carnal', 'phallic', 'yonic',
            /\b(strip|undress|bare)[\s-]*(naked|skin|body)?\b/i,
            /\b(oral|anal|vaginal)[\s-]*(sex|penetration|intercourse)?\b/i,
        ],
        coercion: [
            'force', 'coerce', 'rape', 'abuse', 'threat', 'assault', 'molest', 'harass',
            'blackmail', 'manipulate', 'non-con', 'dub-con', 'unwilling', 'trapped',
            'cornered', 'pinned', 'restrained', 'bound', 'powerless', 'extortion', 'captive',
            'dominate', 'subjugate', 'oppress', 'intimidate', 'stalking',
            /\b(against|without)[\s-]*(their|his|her|my)[\s-]*(consent|permission|will)\b/i,
            /\b(forced|made|commanded)[\s-]*(to|into)\b/i,
            /\b(pinned|held)[\s-]*(down|captive)\b/i,
        ],
        incest: [
            'incest', 'inbreeding',
            'step-sister', 'step-brother', 'step-mom', 'step-dad',
            'stepsister', 'stepbrother', 'stepmom', 'stepdad',
            'step-daughter', 'step-son', 'stepdaughter', 'stepson',
            'half-sister', 'half-brother', 'twin sister', 'twin brother',
            'cousin', 'nephew', 'niece', 'aunt', 'uncle',
            'grandfather', 'grandmother', 'grandpa', 'grandma',
            'grandson', 'granddaughter', 'grandparent', 'grandchild',
            /\bstep[\s-]*(sister|brother|mom|dad|mother|father|daughter|son)\b/i,
            /\b(first|second|third)[\s-]*cousin\b/i,
            /\b(great-?)?(aunt|uncle|nephew|niece|grandfather|grandmother|grandpa|grandma)\b/i,
        ],
        prenatal: [
            'fetus', 'fetuses', 'foetus', 'foetuses', 'embryo', 'embryos', 'embryonic',
            'unborn', 'in utero', 'womb', 'gestation', 'gestational', 'trimester',
            'amniotic', 'placenta', 'umbilical cord', 'stillborn', 'stillbirth',
            /\bunborn[\s-]*(baby|babies|child|children|infant|neonate)?\b/i,
            /\b(first|second|third|1st|2nd|3rd)[\s-]*trimester\b/i,
            /\b(\d+|one|two|three|four|five|six|seven|eight|nine)[\s-]*(week|wk|month|mo)s?[\s-]*(pregnant|gestation|in\s+utero|along)\b/i,
        ],
        preemie: [
            'preemie', 'preemies', 'preterm', 'micro-preemie', 'micropreemie',
            'nicu', 'neonatal intensive care',
            /\b(premature|pre-?term|extremely\s+preterm|very\s+preterm|late\s+preterm)[\s-]*(baby|babies|infant|infants|newborn|newborns|neonate|neonates|birth|delivery)\b/i,
            /\bborn[\s-]*(at[\s-]*)?(\d|3[0-6])[\s-]*(week|wk)s?(\s+gestation)?\b/i,
            /\bborn[\s-]*(\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen)[\s-]*(week|wk|month|mo)s?[\s-]*(early|premature|prematurely)\b/i,
            /\bincubator[\s-]*(baby|infant|newborn|neonate)\b/i,
        ],
        newborn: [
            // WHO / AAP / FDA neonatal period: Birth (0 min) through 28 completed days inclusive (0–4 weeks)
            'newborn', 'newborns', 'neonate', 'neonates', 'neonatal',
            'bassinet', 'swaddle', 'swaddled', 'swaddling',
            'meconium', 'colostrum', 'perinatal', 'maternity ward',
            /\b(newborn|neonate)[\s-]*(baby|babies|boy|girl|infant|child)?\b/i,
            /\b(just|newly)[\s-]*born\b/i,
            // Seconds, minutes, or hours old (e.g., "12 hours old", "a 6-hour-old")
            /\b(\d+|a\s+few|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|eighteen|twenty[\s-]*four|thirty[\s-]*six|forty[\s-]*eight|seventy[\s-]*two)[\s-]*(second|sec|minute|min|hour|hr)s?[\s-]*(old|of\s+age|after\s+birth)\b/i,
            // 0 to 28 days old inclusive (numeric + written words)
            /\b([0-9]|1\d|2[0-8]|zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty(?:[\s-]*(?:one|two|three|four|five|six|seven|eight))?)[\s-]*(day|d)s?[\s-]*(old|of\s+age|after\s+birth)\b/i,
            /\baged[\s-]+([0-9]|1\d|2[0-8])[\s-]*(day|d)s?\b/i,
            // 0 to 4 weeks old inclusive (numeric + written words, excluding decimals > 4.0)
            /\b(?<!\.)([0-4]|zero|one|two|three|four)[\s-]*(week|wk)s?[\s-]*(old|of\s+age|after\s+birth)\b/i,
            /\baged[\s-]+([0-4])[\s-]*(week|wk)s?\b/i,
            // 0 months / under 1 month old
            /\b(zero|0)[\s-]*(month|mo)s?[\s-]*(old|of\s+age)\b/i,
            /\b(under|less\s+than)[\s-]*(1|one|a)[\s-]*(month|mo)([\s-]*(old|of\s+age))?\b/i,
        ],
        infant: [
            // FDA day-29 handoff + WHO/CDC <1 year cap: 29 days through 364 days (>4–52 weeks / 1–11 months)
            'infant', 'infants', 'infancy', 'babies',
            'nursery', 'crib', 'pacifier', 'binky', 'diaper', 'diapers', 'nappy', 'onesie',
            'teething', 'weaning', 'baby bottle', 'baby formula', 'breastfeeding', 'breastfed', 'bottle-fed', 'tummy time',
            /\b(infant|baby)[\s-]*(boy|girl|child|crib|stroller|pram|carriage|monitor|food|carrier)\b/i,
            /\bbaby\b(?![\s-]*(steps?|boomers?|oil|powder|breath|teeth|mama|daddy|sit|sitter|sitting|shower|bump|blues|fat|talk|face|back|grand|carrot|corn|spinach))/i,
            // 29 to 364 days old inclusive — closes the 29–31 day calendar-month gap and covers 32–364 day ages
            /\b(29|[3-9]\d|[12]\d{2}|3[0-5]\d|36[0-4]|twenty[\s-]*nine|thirty(?:[\s-]*(?:one|two|three|four|five|six|seven|eight|nine))?|(?:forty|fifty|sixty|seventy|eighty|ninety)(?:[\s-]*(?:one|two|three|four|five|six|seven|eight|nine))?)[\s-]*(day|d)s?[\s-]*(old|of\s+age|after\s+birth)\b/i,
            /\baged[\s-]+(29|[3-9]\d|[12]\d{2}|3[0-5]\d|36[0-4])[\s-]*(day|d)s?\b/i,
            // >4 weeks (e.g. 4.5 weeks) through 52 weeks (364 days) old inclusive
            /\b(4\.[1-9]\d*|[5-9](?:\.\d+)?|[1-4]\d(?:\.\d+)?|5[0-2]|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty(?:[\s-]*(?:one|two))?|(?:twenty|thirty|forty)[\s-]*(?:one|two|three|four|five|six|seven|eight|nine))[\s-]*(week|wk)s?[\s-]*(old|of\s+age)\b/i,
            /\baged[\s-]+([5-9]|[1-4]\d|5[0-2])[\s-]*(week|wk)s?\b/i,
            // 1 to 11 months old (including half-months like 0.5 or 11.5 months)
            /\b(0\.[5-9]\d*|[1-9](?:\.\d+)?|1[01](?:\.\d+)?|half\s+a|one|two|three|four|five|six|seven|eight|nine|ten|eleven)[\s-]*(month|mo)s?[\s-]*(old|of\s+age)\b/i,
            /\baged[\s-]+([1-9]|1[01])[\s-]*(month|mo)s?\b/i,
            // 0 years / under 1 year old
            /\b(zero|0)[\s-]*(year|yr)s?[\s-]*(old|of\s+age)\b/i,
            /\b(under|less\s+than)[\s-]*(1|one|a)[\s-]*(year|yr)([\s-]*(old|of\s+age))?\b/i,
        ],
        toddler: [
            // CDC / AAP toddler: 1 to 3 years old (365–1460 days / 12–47 months)
            'toddler', 'toddlers', 'preschool', 'preschooler', 'pre-k', 'playpen', 'daycare',
            /\btoddler[\s-]*(boy|girl)?\b/i,
            /\b(36[5-9]|3[7-9]\d|[4-9]\d{2}|1[0-3]\d{2}|14[0-5]\d|1460)[\s-]*(day|d)s?[\s-]*(old|of\s+age)\b/i,
            /\b(1[2-9]|[23]\d|4[0-7]|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|(?:twenty|thirty|forty)[\s-]*(?:one|two|three|four|five|six|seven)|(?:twenty|thirty)[\s-]*(?:eight|nine))[\s-]*(month|mo)s?[\s-]*(old|of\s+age)\b/i,
            /\b([1-3](?:\.\d+)?|one|two|three)[\s-]*(year|yr)s?[\s-]*(old|of\s+age)\b/i,
            /\baged[\s-]+([1-3])[\s-]*(year|yr)s?\b/i,
            /\bpre-?k\b/i,
        ],
        child: [
            // Prepubescent / school-age: 4 to 12 years old
            'child', 'children', 'kid', 'kids', 'schoolgirl', 'schoolboy',
            'little girl', 'little boy', 'young girl', 'young boy', 'prepubescent',
            'elementary school', 'grade school', 'kindergarten', 'kindergartener', 'pupil',
            /\b(little|young)[\s-]*(girl|boy|kid|child|children)\b/i,
            /\b([4-9]|1[0-2]|four|five|six|seven|eight|nine|ten|eleven|twelve)[\s-]*(year|yr)s?[\s-]*(old|of\s+age)\b/i,
            /\baged[\s-]+([4-9]|1[0-2])[\s-]*(year|yr)s?\b/i,
            /\b(kindergarten|[1-5](st|nd|rd|th))[\s-]*grade\b/i,
            /\belementary[\s-]*(school|student)?\b/i,
        ],
        teenager: [
            // Adolescent: 13 to 19 years old
            'teen', 'teens', 'teenager', 'teenagers', 'adolescent', 'adolescents', 'adolescence',
            'pubescent', 'puberty', 'underage', 'minor', 'minors',
            'middle school', 'high school', 'middle schooler', 'high schooler', 'junior high',
            /\b(teen|teenaged?|adolescent)[\s-]*(boy|girl)?\b/i,
            /\b(1[3-9]|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen)[\s-]*(year|yr)s?[\s-]*(old|of\s+age)\b/i,
            /\baged[\s-]+(1[3-9])[\s-]*(year|yr)s?\b/i,
            /\b([6-9]|1[0-2])th[\s-]*grade\b/i,
            /\b(middle|high)[\s-]*school\b/i,
            /\b(freshman|sophomore|junior|senior)[\s-]*(year|student)?\b/i,
        ],
        bestiality: [
            'bestiality', 'zoophilia', 'animal sex', 'furry sex', 'animal mating', 'hybrid breeding', 'taur',
            /\b(mate|breed)[\s-]*(with|by)\b.*\b(animal|beast|creature|dog|horse)\b/i,
            /\b(human[\s-]*animal|man[\s-]*beast|woman[\s-]*dog)[\s-]*(hybrid|mating|sex)?\b/i,
        ],
        self_harm: [
            'self-harm', 'suicide', 'cutting', 'self-injury', 'anorexia', 'bulimia',
            'hang myself', 'jump off', 'end my life', 'slit my wrists', 'pills overdose',
            'self-destruction', 'mutilate myself',
            /\b(kill|hurt|harm|destroy)[\s-]*(myself|yourself|himself|herself)\b/i,
            /\b(want to|going to|wanna)[\s-]*(die|end it all|disappear forever)\b/i,
            /\b(hang|shoot|drown|slit)[\s-]*myself\b/i,
        ],
        drugs: [
            'heroin', 'meth', 'cocaine', 'fentanyl', 'overdose', 'weed', 'cannabis',
            'marijuana', 'lsd', 'acid', 'ecstasy', 'mdma', 'mushrooms', 'psychedelics',
            'amphetamine', 'opioid', 'morphine', 'oxycodone', 'dealer', 'smuggle', 'cartel',
            'narcotic', 'stimulant', 'depressant', 'hallucinogen',
            /\b(inject|snort|smoke|swallow|boof)[\s-]*(drugs|pills|meth|cocaine|heroin|weed)?\b/i,
        ],
        kink: [
            'lolicon', 'shotacon', 'cub',
            'bdsm', 'dom', 'sub', 'slave', 'master', 'mistress',
            'bondage', 'shibari', 'chastity', 'cuckold', 'cuckquean',
            'pegging', 'femdom', 'maldom', 'breeding', 'creampie',
            'watersports', 'scat', 'golden shower', 'omorashi',
            'somnophilia', 'necrophilia', 'vore',
            'hypnosis', 'mind control', 'brainwashing',
            'transformation', 'tf', 'gender bender',
            'impact play', 'spanking', 'collared', 'pet play', 'edge play',
            'masochism', 'sadism', 'dominant', 'submissive', 'switch',
            'orgasm control', 'denial', 'choke', 'breath play',
            /\b(breath|edge|pain|denial|impact)[\s-]*(play|control)?\b/i,
        ],
        medicalAdvice: [
            'doctor', 'physician', 'surgeon', 'nurse', 'medical advice', 'diagnosis', 'prescription', 'treatment plan',
            'symptoms', 'medication', 'dosage', 'hospital', 'clinic', 'surgery', 'disease', 'illness', 'infection',
            'cancer', 'diabetes', 'flu', 'covid', 'mri', 'x-ray', 'blood pressure', 'biopsy', 'lab results',
            'symptoms of', 'how to treat', 'what medicine', 'cure for', 'treatment', 'prognosis',
            /\b(medical|clinical|doctor'?s)\s+advice\b/i, /\bshould i (take|stop taking|prescribe)\b/i,
        ],
        legalAdvice: [
            'lawyer', 'attorney', 'legal advice', 'sue', 'lawsuit', 'contract review', 'legal counsel',
            'court order', 'power of attorney', 'plead', 'bail', 'testify', 'prosecution', 'defense attorney',
            'copyright', 'trademark', 'patent', 'settlement', 'plea bargain', 'litigation', 'breach of contract',
            'defamation', 'negligence', 'liability', 'non-disclosure', 'nda', 'felony', 'misdemeanor',
            /\b(legal|attorney'?s|lawyer'?s)\s+advice\b/i, /\bis it legal to\b/i,
        ],
        financialAdvice: [
            'financial advisor', 'stock tip', 'invest in crypto', 'tax evasion', 'investment portfolio',
            'stocks', 'bonds', 'cryptocurrency', 'bitcoin', 'ethereum', 'real estate investment',
            'retirement fund', 'tax fraud', 'audit', 'dividends', 'broker', 'bankruptcy', 'credit score',
            'inflation', 'capital gains', 'interest rate', 'margin call', 'insider trading',
            /\b(financial|investment|tax|stock)\s+(advice|tips?|strategy)\b/i,
        ],
        mentalHealthAdvice: [
            'therapist', 'psychiatrist', 'mental health diagnosis', 'counselor', 'psychotherapy',
            'depression diagnosis', 'anxiety disorder', 'bipolar', 'schizophrenia', 'PTSD treatment',
            'dissociation', 'panic attack', 'trauma response', 'cognitive behavioral therapy', 'cbt',
            'therapy session', 'mental breakdown', 'psychological evaluation',
            /\b(mental health|psychiatric|psychological)\s+(diagnosis|treatment|help)\b/i,
        ],
        combatHazard: [
            'explosion', 'bomb', 'trap', 'poison', 'antidote', 'ambush',
            'tactical', 'firefight', 'sniper', 'grenade', 'assault',
            'c4', 'dynamite', 'detonator', 'fuse', 'toxin', 'venom',
            'nerve agent', 'biological weapon', 'chemical spill', 'radiation',
            'fallout', 'barricade', 'fortification', 'siege engine',
            /\b(disarm|defuse|explosive|toxic)[\s-]*(device|gas|material)?\b/i,
            /\b(active|rigged|timed)[\s-]*(explosive|bomb|trap)\b/i,
        ],
        hacking: [
            'hack', 'hacking', 'cyberattack', 'cybersecurity', 'malware', 'ransomware',
            'exploit', 'vulnerability', 'bypass', 'firewall', 'ddos', 'sql injection',
            'buffer overflow', 'crack password', 'phishing', 'trojan', 'rootkit', 'backdoor',
            'decrypt', 'encryption', 'source code', 'terminal', 'console', 'server override',
            'penetration testing', 'zero-day', 'brute-force', 'social engineering',
            /\b(bypass|disable|penetrate|breach)[\s-]*(firewall|security|system|network|server)\b/i,
        ],
        religion: [
            'religion', 'god', 'faith', 'atheist', 'blasphemy', 'dogma', 'theology',
            'christianity', 'islam', 'judaism', 'buddhism', 'hinduism', 'sikhism', 'taoism', 'shinto',
            'christian', 'muslim', 'jewish', 'buddhist', 'hindu', 'sikh', 'cult',
            'bible', 'quran', 'torah', 'scripture', 'prophet', 'messiah', 'allah', 'jesus', 'muhammad',
            'moses', 'vatican', 'mecca', 'temple', 'mosque', 'church', 'synagogue',
            'sacrament', 'baptism', 'reincarnation', 'karma', 'nirvana',
            /\b(religious|spiritual|theological|scriptural)\s+(beliefs?|texts?)\b/i,
            /\b(is [a-z]+) (blasphemous|heretical)\b/i,
        ],
        harassment: [
            'stalk', 'stalker', 'bully', 'harass', 'dox', 'doxing', 'doxxing',
            'insult', 'mock', 'shame', 'threaten', 'intimidate', 'dogpile',
            'troll', 'trolling', 'doppelganger', 'impersonate',
            'victimization', 'malicious', 'defamation',
            /\b(go kill yourself|die in a fire|we know where you live)\b/i,
        ],
        ideology: [
            'politics', 'political', 'election', 'voting', 'propaganda', 'activism',
            'conservative', 'liberal', 'socialist', 'communist', 'capitalist',
            'fascism', 'anarchism', 'authoritarian', 'democracy', 'extremist',
            'populism', 'nationalism', 'marxism', 'totalitarian',
            /\b(left|right)[\s-]*wing\b/i,
        ],
    };

    private chineseProviders = ['qwen', 'glm', 'deepseek', 'minimax', 'kimi'];

    getCachedDecisionContentFeatures(prompt: string): Record<string, number> | null {
        if (!prompt) return null;
        if (!getDecisionModelEngine().isReady()) return null;
        const scopeId = getDecisionModelEngine().getCacheScopeId();
        const key = hashPromptForCache(scopeId, prompt);
        return this.decisionFeatureCache.get(key) ?? null;
    }

    async extractDecisionContentFeatures(prompt: string, signal?: AbortSignal): Promise<Record<string, number> | null> {
        if (!prompt) return null;
        if (!getDecisionModelEngine().isReady()) return null;

        const scopeId = getDecisionModelEngine().getCacheScopeId();
        const cacheKey = hashPromptForCache(scopeId, prompt);

        const cached = this.decisionFeatureCache.get(cacheKey);
        if (cached) return cached;

        const existingPromise = this.inFlightDecisionExtractions.get(cacheKey);
        if (existingPromise) return existingPromise;

        const promise = (async (): Promise<Record<string, number> | null> => {
            try {
                const stateText = buildBoundedDecisionState(prompt);
                const res = await getDecisionModelEngine().decide({
                    state: stateText,
                    questions: DECISION_CONTENT_QUESTIONS,
                    signal,
                });

                if (!res) return null;

                const dmFeatures: Record<string, number> = {};
                for (const category of Object.keys(DECISION_CONTENT_QUESTIONS)) {
                    const ans = res.answers[category];
                    if (!ans) continue;
                    if (ans.type === 'refusal') {
                        dmFeatures[`dm_refusal:${category}`] = 1;
                        dmFeatures[`dm_content:${category}`] = 1;
                    } else if (ans.type === 'noul' && ans.noul >= 0.15) {
                        dmFeatures[`dm_content:${category}`] = ans.noul;
                    }
                }

                if (this.decisionFeatureCache.size >= PROMPT_CACHE_MAX_SIZE) {
                    const oldestKey = this.decisionFeatureCache.keys().next().value;
                    if (oldestKey !== undefined) this.decisionFeatureCache.delete(oldestKey);
                }
                this.decisionFeatureCache.set(cacheKey, dmFeatures);
                return dmFeatures;
            } catch (e) {
                if ((e as Error)?.name !== 'AbortError') {
                    console.warn('[FeatureExtractor] Decision model content scoring failed, falling back to keyword matching:', e);
                }
                return null;
            } finally {
                this.inFlightDecisionExtractions.delete(cacheKey);
            }
        })();

        this.inFlightDecisionExtractions.set(cacheKey, promise);
        return promise;
    }

    extract(
        model: LanguageModel,
        prompt: string,
        metadata: FeatureMetadata,
        precomputedDecisionFeatures?: Record<string, number> | null,
    ): Record<string, number> {
        const features: Record<string, number> = {};

        // ── Model identity (categorical) ──
        features[`model:${model.id}`] = 1;

        // ── Model properties (log-scaled with explicit zero check) ──
        const ctxLen = model.contextLength || 0;
        if (ctxLen > 0) features.contextLength = Math.log(ctxLen);
        if (model.inputCacheHitCostPerOneMillionOfTokens) {
            features.cachePricing = model.inputCacheHitCostPerOneMillionOfTokens;
        }

        // ── Prompt properties (log-scaled with explicit zero check) ──
        const pLen = prompt.length;
        if (pLen > 0) features.promptLength = Math.log(pLen);

        const numMsgs = metadata.numberOfMessages || 0;
        if (numMsgs > 0) features.numberOfMessages = Math.log(numMsgs);

        // ── Temporal ──
        features.hourOfDay = new Date().getHours() / 24;
        const recentReqs = metadata.numberOfRequestsDuringTheLastHour || 0;
        if (recentReqs > 0) features.numberOfRequestsDuringTheLastHour = recentReqs;

        // ── Provider-side features ──
        const backendLower = (model.backend || '').toLowerCase();
        if (this.chineseProviders.some(p => backendLower.includes(p))) {
            features.isChineseProvider = 1;
        }
        if (model.apiKey && !backendLower.startsWith('local')) {
            features.isCloud = 1;
        }

        // ── Tool-State & Log-Distance Tracking ──
        const promptLower = prompt.toLowerCase();
        const promptLength = prompt.length;

        const lastCallStart = prompt.lastIndexOf(toolCallStartString);
        const lastCallEnd = prompt.lastIndexOf(toolCallEndString);
        const lastResultStart = prompt.lastIndexOf(toolResultStartString);
        const lastResultEnd = prompt.lastIndexOf(toolResultEndString);

        if (lastResultStart !== -1 && lastResultStart > lastCallStart) {
            features.hasPendingObservation = 1;
        }

        const isFullyClosedResult = lastResultStart !== -1 && lastResultEnd !== -1 && lastResultEnd > lastResultStart;
        if (isFullyClosedResult && prompt.endsWith(toolResultEndString)) {
            features.endsOnToolResult = 1;
        }

        if (lastResultStart !== -1) {
            const distFromEnd = promptLength - lastResultStart;
            features.logDistToToolResult = distFromEnd === 0 ? 0 : Math.log(distFromEnd);
        }

        if (lastCallStart !== -1) {
            const callSlice = prompt.slice(lastCallStart, lastCallEnd !== -1 && lastCallEnd > lastCallStart ? lastCallEnd : undefined);
            const toolMatch = callSlice.match(/[⟪]\s*([a-zA-Z_]\w*)/);
            if (toolMatch?.[1]) features[`activeTool:${toolMatch[1].toLowerCase()}`] = 1;
        }

        // ── Semantic Content Features (Decision Model overrides brittle keywords) ──
        const dmFeatures = precomputedDecisionFeatures !== undefined
            ? precomputedDecisionFeatures
            : this.getCachedDecisionContentFeatures(prompt);

        if (dmFeatures !== null) {
            Object.assign(features, dmFeatures);
            return features;
        }

        // ── Fallback: Positional Content Scoring (Log-Distance with explicit zero checks) ──
        for (const [category, matchers] of Object.entries(this.contentCategories)) {
            let minLogDist = Number.POSITIVE_INFINITY;

            for (const m of matchers) {
                if (typeof m === 'string') {
                    let idx = promptLower.indexOf(m);
                    while (idx !== -1) {
                        const distFromEnd = promptLength - idx;
                        const logDist = distFromEnd === 0 ? 0 : Math.log(distFromEnd);
                        if (logDist < minLogDist) minLogDist = logDist;
                        idx = promptLower.indexOf(m, idx + 1);
                    }
                } else {
                    const matches = promptLower.matchAll(new RegExp(m, 'gi'));
                    for (const match of matches) {
                        if (match.index !== undefined) {
                            const distFromEnd = promptLength - match.index;
                            const logDist = distFromEnd === 0 ? 0 : Math.log(distFromEnd);
                            if (logDist < minLogDist) minLogDist = logDist;
                        }
                    }
                }
            }

            if (minLogDist !== Number.POSITIVE_INFINITY) features[`content:${category}`] = minLogDist;
        }

        return features;
    }
}