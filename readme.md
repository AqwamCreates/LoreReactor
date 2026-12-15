# LoreReactor™: Let The AIs Control Your World!

Author: Aqwam Harish Aiman

Email: aqwam.harish.aiman@gmail.com

LinkedIn: https://www.linkedin.com/in/aqwam-harish-aiman/

YouTube: https://www.youtube.com/channel/UCUrwoxv5dufEmbGsxyEUPZw

## Introduction

LoreReactor™ is a highly configurable AI application platform available as a web UI and standalone desktop application.

It provides a shared environment for creating AI-powered characters, interacting with them, building fictional worlds, automating tasks and experiencing different forms of interactive media.

Depending on your configuration, LoreReactor™ can function as:

### AI Roleplay Application

* Have conversations with individual or multiple AI characters.

* Import character cards and create custom characters.

* Maintain independent character memories, perspectives and personalities.

* Build fictional worlds using characters, contexts and locations.

* Let characters interact with one another based on their personalities and behavioural statistics.

* Create reusable roleplay templates.

### AI Companion Application

* Have AI characters accompany you while using your computer.

* Interact through text, voice and visual interfaces.

* Let characters initiate conversations autonomously.

* Give characters access to your screen, camera and other enabled tools.

* Maintain persistent character identities and memories.

### AI Virtual Assistant

* Give AI characters access to operating system tools.

* Execute shell commands and interact with computer inputs.

* Open websites and search the web.

* Enable characters to perform tasks through configured tools.

### Playable Anime / Cartoon / TV Show / Movie Experience

* Generate images and videos based on character interactions.

* Present scenes through an interactive, visual-focused interface.

* Use previous scene imagery as visual context for subsequent generations.

* Combine AI-generated media with conversational interactions.

### Visual Novel

* Experience conversations and interactions through visual novel interfaces.

* Display character expressions, images and locations.

* Let multiple characters interact within shared locations.

* Represent character movements and interactions through scene changes.

### Game Engine

* Design characters, locations, transports and events for a world.

* Place objects and configure state machines in your own terms to create your own gameplay.

* Take advantage of multiplayer capabilities to host players that will interact with your designed characters.

* AI-driven text-based games allows you have large narrative freedom when compared to traditional games. 

### AI Orchestration Platform

* Combine multiple language, decision, image, video and audio models.

* Use locally hosted models or cloud-based APIs.

* Configure model selection strategies.

* Combine free-tier and premium-tier providers to manage usage costs.

### Time-Travel Simulation

* Generates a `timelinedId` whenever a character's message is converged to the past, creating a new and separate identity of the past character. If the 'past' character is user-controlled, the AI will take the past character in place. This `timelineId` then gets propagated onto the next message until time-travelling occurs.

* Supports time travel to the past and the future. Time travelling to the future would be trivial due to only needing to generate multiple texts to the future while the character time travels to the future but have real-world resource costs.

* Best for people who want to experience:

	* Interacting past selves while inhabiting the same body from the future by your past selves' perspective.

 	* Interacting other characters at the future while the characters searches for the missing person between the current and the future time.

These experiences share the same underlying characters, memories, locations, chat sessions, models and tools. You can combine them within the same application.

## Getting Started

You can start chatting by adding characters and language models.

Choose cloud-based language models for easier setup. Other components, including local inference backends, speech processing, image generation and video generation, are optional until you are ready to use them.

You can also try LoreReactor™ directly through [GitHub Pages](https://aqwamcreates.github.io/LoreReactor), with limited functionality.

## Warning

LoreReactor™ grants AI characters unrestricted access to your host OS, hardware, and physical environment. We are not responsible if your AI waifu / husbando locks you out of your PC.

## Preview

* [Screenshots](screenshots.md)

## Project Information

Created using TypeScript, Vite, React, Node.js, Express.js and Tauri.

LoreReactor™ is licensed under a custom source-available license. It is not an open-source project.

## Capabilities

| Feature                                              | Desktop App    | Desktop Web UI | Mobile Web UI  | GitHub Pages  |
|------------------------------------------------------|----------------|----------------|----------------|---------------|
| Desktop Overlay                                      | Supported      | Not Supported  | Not Supported  | Not Supported |
| OS Tools                                             | Supported      | Supported      | Not Supported  | Not Supported |
| Local Non-WebGPU / Non-WASM Inference                | Supported      | Supported      | Not Supported  | Not Supported |
| Accessible From Other Devices Through Local Networks | Not Supported  | Supported      | Not Supported  | Not Supported | 

## Quick Setup

First, you need to run ```git clone https://github.com/AqwamCreates/LoreReactor.git```.

Then, you need to run ```cd LoreReactor```.

Then, you need to run ```npm run install``` or ```npm install```.

Finally, you need to run this code depending on your operating system.

| Operating System | Windows                 | Mac / Linux            |
|------------------|-------------------------|------------------------|
| Website          | ```start/website.bat``` | ```start/website.sh``` |
| Binary           | ```start/binary.bat```  | ```start/binary.sh```  |

You then can use LoreReactor™ directly or install the local backends first. The cloud setup have been fully prepared for you.

## Features

### Characters

* Each character have their own memories and information based on their own perspectives, so the characters will not know other characters' memories and information.

* Supports per-location group chats.

* Characters can use their own Token Sampler or shared Token Samplers.

* Each character has these character stats which are automatically inferred from the character's system prompt unless overridden:

| Character Stat                      | Properties                                                                                 |
|-------------------------------------|--------------------------------------------------------------------------------------------|
| ```initiativeWeight```              | The speaking order when multiple characters respond.                                       |
| ```chatProbability```               | The chance of responding per turn.                                                         |
| ```maximumChatStamina```            | The maximum number of paragraphs per message.                                              |
| ```chatStaminaRegenerationRate```   | The chat stamina regeneration per second.                                                  |
| ```nameSensitivity```               | The modifier for when to trigger characters' response when the character's name is called. |
| ```chatImpatienceSensitivity```     | The modifier for how long the character will be able to stay quiet.                        |
| ```visualSensitivity```             | The sensitivity to the face's movement to trigger characters' response.                    |
| ```audioSensitivity```              | The sensitivity to the voice audio to trigger characters' response.                        |
| ```skipProbability```               | The probability of skipping an action.                                                     |
| ```memoryRetentionWeight```         | The threshold on activating the memories.                                                  |
| ```contextSensitivity```            | The sensitivity control on triggering context involving the character.                     |
| ```maximumActionStamina```          | The maximum distance that the character can go when travelling to different locations.     |
| ```actionStaminaRegenerationRate``` | The action stamina regeneration per second.                                                |

These are orthogonal axes. A shy-but-quick character behaves differently from a boisterous-but-deferential one.

* Internal ID prompt safety: All characters are referenced as Character N internally in prompts, with display names converted back post-generation. This prevents attribution collapse with unrevealed characters, similar names, or multi-character conversations. An identity map in the system block teaches the model real names progressively. Small models (≤10B) have weak attention discrimination between similar names. Uniform positional identifiers eliminate attribution failures entirely. The identity map provides progressive name learning without sacrificing prompt safety.

* When time travelling is involved, the `timelineId` will be appended after the internal ID, making it clear that this is a character that came from the future. The `timelineId` will be attached to the interaction messages and the derivatives associated with the character.

### Tools

* Over 60 tools that includes:

  *  OS-level controls
    
  *  Running shells
  
  *  Controlling your inputs and hardware
 
  *  Viewing your screen and front camera
  
  *  Opening your web browsers
 
  *  Search the web
 
  *  Time travel

* The tools can be inferred from the character's system prompt under user's control.

### World

Users can structure their chat sessions to have:

* Locations: Enables location-specific characters' perspective, reducing the likelihood of the characters mindreading or echoing other characters. The characters can also get stamina regeneration bonuses at certain locations. Locations can have owners, leading to creation of locks and keys. The locks and keys can be either physical or remote. Be careful though! Once a key is given to other characters, they can duplicate the key as well! At that point, to make that key useless, you must remove the lock associated with the key while having other locks present.

* Transports: Enables the reduction of operators' action stamina consumption per kilometre and giving bonuses to the passengers' action stamina regeneration. Just like characters, the transport can run out of energy too! Users can set the transport to be self-rechargeable or recharge at specific locations. Transports can also attach other transports, where the pulling transport will also bear the sum of all energy consumption per kilometers for all of the attached transport. Transports also share the same locations' owner system, including key duplication and lock removal!

* Contexts: Enables the activation of lore, storyline and anything that is related to the world's narrative.

* Events: Enables the activation of quests, structured exploration and dynamic storyline gameplay. The characters can receive or lose items, keys and tools when encountering these events.

* Audio: Enables location-specific or phrase-specific audio playing in the background.

### Immersion

* The characters have the option to see your real-life face by enabling the front camera.

* Have a real-time conversation using voice activity detection, speech-to-text, face detection and voice audio classification models.

* The characters can also react to your screen for real-time interaction.

* If decision models are used, then it would influence:

	* Co-located characters' interaction with the protagonist, including: conversation turns, check-up timings, reactivity to your front camera image and many more.
   
	* Off-screen characters' movements between locations.

* Click on the character images to perform quick actions to that particular character in any format you want.

* Character names appear beneath their profile picture starting from the message after they first say their name. This preserves the surprise of reading the revelation in-dialogue before seeing it reflected in the UI.

### Models

* Uses user-defined models either locally or from the cloud. These includes:

	* Language

 	* Text-to-speech 

  	* Speech-to-text

	* Image generation
 
 	* Video generation
  
 	* Decision (a.k.a. System one)

* Uses WebGPU / WASM for:

  * Sentiment analysis

  * Embedding
 
  * Voice activity detection
  
  * Face detection
 
  * Gaze estimation
 
  * Hand detection
 
  * Hand landmarker 
 
  * Pose estimation

* Helps control your costs by using both of your free tiers and premium tiers through model strategies.

* Supports multiple cloud API Providers, including: OpenRouter, Google AI Studio, DeepSeek.

### Chats

* Each chat session can have independent Characters, Contexts, Locations and Audio Tracks.

* Can use front image camera for real-time character face capture and reaction in the standalone application and desktop-based websites.

* A chat session can use multiple instructions that can be triggered using regular expressions and binding to entities like Characters, Contexts and Locations. These instructions can also include images as well.

* Messages can also be filtered based on regular expression and co-located Characters criteria.

* Save the chat session as a template through the World objects for future roleplays.

* History branching with position labelling where the new history is extended from current history.

* History cloning where the current history is fully cloned (including the history it is branched from) and becomes a separate new history.

* Supports mass delete messages where deleting earlier message cascades the future messages.

* Supports mass regenerate messages where regenerating from the user's message causes a new conversation turn for the AI characters.

### User Interface

Multiple view modes to match the atmosphere of your roleplay:

| View Mode    | Description                                                                                                  |
|--------------|--------------------------------------------------------------------------------------------------------------|
| Ladder       | Classical text message app style.                                                                            |
| Cinematic    | Focused on face-to-face interaction.                                                                         |
| Visual novel | See characters' movements and interactions based on the locations.                                           |
| Card         | Dungeon master style without any character images.                                                           |
| Video chat   | Hands-free voice and media interaction.                                                                      |
| Interactive  | Focuses on displaying videos and images of the scenes instead of text messages for more direct interactions. |

* Companion overlay window can be also activated using the binary versions of the LoreReactor™ app, enabling even more personal interaction whenever you are, including playing games, browsing the web, writing an essay and so on.

* Uses 9:16 aspect ratio for character images and can show different character expressions.

### Quality-Of-Life

* Uses Factorization Machines (with decision model when enabled) when to determine the best model to choose from based on censorship and user-acceptance criteria through implicit user feedback.

	* The selected model would be rewarded when the user continues chatting without any interruption.

 	* Otherwise, the selected model would be punished when the user regenerates the message, receives censorship messages or have broken responses.

* Uses Naive Bayes (with decision model when enabled) to determine how you would like to format your roleplays and actions, making LoreReactor™ able to predict your desired formatting in a click of a button.

* Uses Markov (with decision model when enabled) to cut costs by using the entirety of the characters' own messages as training data to produce character-specific messages through contrastive learning and turn-based time decay. This is only used when the language model meets this threshold: ```baseThreshold = (TTFT_(sec) × TPS)/(1 - inputCacheMissCost/outputCost)```.

### Data

* Imports all kinds of character cards and convert them into LoreReactor™-compatible ones.

* Capable of exporting and importing LoreReactor™ data including bulk characters, contexts, locations, audio tracks, transports, events and world selections in JSON format. This means you will be able to share the full world with other people without manually needing to attach individual lore books to each characters. The data can be exported in two ways:

 	* LorePack: Contains all the assets and data stored in LoreReactor's custom zip file format.

	* JSON: Contains all the text-based information in the classic JSON file format.

* Character's interaction messages are stored in Directed Acyclic Graph (DAG) pointed by the interaction data at a chronological order. This enablies easy branching, cloning and time travel.

* Stores the user data in JSON format.

### Prompt

* You can add or remove your own prompt blocks or the default ones that came with the app. This can be done by adjusting the profile's settings.

* Lazily builds prompt parts where the prompt parts from the prompt block are enabled from the profile's settings to reduce computational resources.

* Includes prompt blocks for:

	* Pattern removal: Removes patterns from phrases and sentences from the chat history that could potentially lead to repetition of the patterns in characters' future responses.

	* Repetition removal: Removes repeated phrases and sentences from the chat history, reducing the likelihood of the AI character to repeat or echo previous messages. 

 	* Anti-repetition nudge: Adds text instructions to steer the AI characters from repeating or echoing previous messages by asking the AI characters to break the conversation flow.
 
* The prompt can be improved further by enabling the decision models.

### Multiplayer

* A single-player session can be converted to multiplayer session without the need for centralized servers. One user will be selected as host and the others will be selected as clients.

* The host can borrow clients' models so that users can have a shared pool of resources with the host orchestrating the distribution. 

* Branching or cloning a multiplayer session would lead creation of session that works independently and disconnect that user from the main multiplayer session. If the host does this, then a client with the longest session time other than the host becomes a new host.

* The host can share their own characters to clients and can also approve the usage of clients' own characters.

* Bidirectional consent is generally used for sharing of characters, models or any other resources between the host and the client.

### Character Realism

## Codebase History

* During the initial days of lacking users, the codebase encountered multiple updates that are not backward compatible. This is because we want to pay off the tech debt accumulated throughout the project's development so that the future maintenance would be easier.

* I personally want to use this application for myself. So, I would basically encounter bugs in terms of users' perspective, leading me to immediately fix it due to breaking my immersion during the roleplay.

* The codebase had rough edges at the start, but over time, it got better and it gets easier to add new features in the future.

* The major backward-incompatible changes are in this following order:

	1. Addition of the `interactionHistories[location.id]`: While we previously had location systems, it had an issue where this is limited to regular expressions and for a single protagonist (a.k.a. user-controlled characters). Transitioning from `interactionHistory` to `interactionHistories[location.id]` in the `interactionData` object meant that we had to break dozens of service, component, hooks and utility files.

  	2. Addition of the multiplayer mode: I... I really don't know why... I have seriously have no idea why I added multiplayer other than "What if I implemented it?" Though, I did remember saying that it was great for resume. Yeah, that's pretty much it. Had to introduce read-only modals so that to inform users that these are host's assets and you can't edit them! This pretty much breaks every hooks I had related to the modal management since I was trying to differentiate between the host's and client's stuff.
 
  	3. The Great Refactor One: I noticed that the Qwen 3.8 Max and Qwen 3.7 Max has a habit of creating duplicating hooks and functions, leading to extreme bloat! I broke so many stuff just to try to debloat things! The complicated way of storing chat session data through `interactionData` object doesn't help either.
 
  	4. The Great Model Additions: The only model type that the users can configure back then was the language model. Given that I personally want free tier cloud API models for better quality roleplay, I decided to include the other models, which ended up introducing several new files that interferes with other files' operations. Getting these wired up were a nightmare as the job is mostly repetitive, but I cannot perform DRY principle due to some variations of how these different types of models work.
 
  	5. The Great View Additions: Unsatisfied by the current view modes (Ladder, Cinematic and Visual Novel), I ended up adding three more view modes (Card, Video Chat and Interactive) which had its own configurations. I hat do destroy the whole first-view UIs, which ended up propagating to my app modals. It was so painful to see that my beautiful UI that I worked hard on is broken while I frantically try so hard to fix it since I want to go back to roleplay.
 
  	6. The Great Refactor Two: The codebase is yet again to become convoluted since almost all the LLMs keep forgetting that they need to break backward compatibility! So many redirections and aliases for no apparent reason. In here, I ended up making full sweep everywhere. Because of the accumulating backward compatibility codes, breaking one of these codes creates a huge chain reaction and ended up causing me to spend a lot of time fixing them. Even my components weren't safe!

## Notes

* [If You Ever Wonder Why This Has Been Discontinued, Have A Look Here!](https://github.com/AqwamCreates/DataPredict/blob/main/docs/WhyDidThisLibraryWasCreatedInTheFirstPlace.md)

* Apparently, this project's codebase has gotten to the point where even making minor additions, edits or deletions to the features causes it to eat up to half of Gemini 4 Argon's 1,048,576-token window size. It is impossible to fit every code into a model's context window without any some kind of summarization or information loss. This project have over 300 files!
