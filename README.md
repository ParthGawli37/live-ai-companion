# TalkVerse

A live AI companion that replies fast, switches between free APIs and a model on your own computer, and can take on configurable personalities.

**Now:** a messenger-style chat with personalities that text like people, and automatic switching between APIs. It also takes live voice calls. It remembers you between chats, and each personality has a relationship with you that grows or cools down.

Chats are saved in your browser, on your computer. The person you are chatting with may text first, at most once until you answer; turn that off under **Settings, Chats**.

It is laid out like a desktop messenger. The bar on the left leads to Chats, Calls, Settings and your profile. The chat list has the chats you started; everyone else is under **New chat** or turns up when you search. Right-click a chat to pin it, add it to favourites, mark it as unread, clear it or delete it. Click the name at the top of a chat to see who it is. Theme, text size and wallpaper are under **Settings, Chats**. Settings and your profile open over the whole window, and the chat you had open is still there when you go back.

**With one message:** right-click it, or press the arrow in its corner. You can react, reply, copy, forward it to up to five chats, pin it to the top of the chat for a day, a week or a month, star it, edit it if it is yours, or delete it. Double-clicking a message also replies to it, and the smiley next to it reacts. Click the reactions under a message to see who gave them, and click your own there to take it back. They know what you replied to, how you reacted and what you forwarded. A reaction is mentioned with your next message, so it takes no request; each chat you forward to answers, which takes one. **Delete for everyone** leaves a note that you deleted something, and **Delete for me** leaves nothing. Starred messages are under the three dots above your chats and on each contact's page.

**If something looks broken:** open **Settings, Fix problems**. **Refresh** loads every part of the app again. **Reset the screen** also puts the looks back to how they came and sets damaged saved entries aside. Both keep your chats, groups, levels, rewards, voices, keys and profile. `Ctrl+Alt+R` refreshes from anywhere, and if the app can't open, the same two buttons appear at the top of the page.

## Start it with one word (Windows)

Set it up once, in PowerShell:

```powershell
uvx --refresh-package live-ai-companion --from git+https://github.com/ParthGawli37/live-ai-companion@live companion --install
```

Then open a new terminal, whenever you like, and type:

```
talk
```

That gets the newest version, finds your API keys, starts Ollama if you have it and opens the chat. Without internet it starts the version you already have. `talk --no-update` skips the update. `companion` does the same as `talk`. If you did the setup when the app had another name, start it once with the word you used then (`companion` or `kin`) and `talk` is added. `kin` is removed then.

Setup needs [uv](https://docs.astral.sh/uv/) (`winget install astral-sh.uv`) and [Git](https://git-scm.com/downloads). It adds `talk.cmd` and `companion.cmd` in `%LOCALAPPDATA%\Microsoft\WindowsApps`, where Sentinel puts its command too, and a small version file in `%LOCALAPPDATA%\live-ai-companion`. Delete all three to undo it. uv keeps a cached copy of the code and packages; `uv cache clean` removes everything uv has cached.

The command follows the `live` branch.

To change settings, put your own `config.toml` or `.env` in a folder called `.companion` in your home folder. If you use a copy of the project instead, edit the files there.

## Use it on your phone, with the computer off

TalkVerse can also run online, for you alone. Your phone and computer then open the same one, with the same chats, settings and keys. It runs on [Vercel](https://vercel.com/docs/plans/hobby) with a [Neon](https://neon.com/pricing) database. Both have a free plan for personal use that needs no card. Free plans have limits: when one is used up, the online TalkVerse stops until it resets, and nothing is charged.

**Set it up once:**

1. Open <https://vercel.com/new>, sign in with GitHub and import `live-ai-companion`. Before you press **Deploy**, open **Environment Variables** and add `TALKVERSE_PASSWORD` with a new password of at least 12 letters. Don't reuse one, because it protects your keys.
2. In the Vercel project, open **Storage**, create a **Neon** database (region Singapore, plan Free) and connect it to the project.
3. Open **Deployments**, press the three dots next to the newest one and choose **Redeploy**.
4. On your computer, start `talk` and open **Settings, Use on your phone**. Paste the address Vercel shows for your project and the password, then press **Send everything**.
5. On your phone, open the address in Chrome and sign in. Press Chrome's three dots, **Add to Home screen**, **Install**. Or use the Android app, see below.

From then on `talk` opens the online one. `talk --here` opens the copy on your computer, which is the only one that can use the model on your computer. Messages written there do not go online.

**How it stays yours:** nothing but the login page opens without the password, wrong passwords are limited, and a device stays signed in for up to 180 days. API keys are encrypted with your password. Chats, pictures, shared files and voice messages are in your Neon database without that extra encryption, so the server and anyone who gets into your Vercel or Neon account could read them. To sign every device out, change `TALKVERSE_PASSWORD` in Vercel and redeploy. The saved keys can't be read after that, so press **Send everything** on your computer again.

**Without signal** it still opens and shows your chats, but replies, calls and new voices need internet. Notifications only come while it is open.

The online copy follows the `main` branch. The server part is `src/companion/online.py` and `vault.py`, and `static/sync.js` keeps the devices the same.

### Keep a copy on GitHub

**Settings, GitHub** in the copy on your computer (`talk --here`) syncs your chats, groups, contacts, levels, memories, pictures, voice messages, shared files and settings with a private repository. It uses the Git that is already signed in on your computer. Create an empty private repository once, press **Sync with GitHub**, and do the same on another computer to have everything there. When two computers changed the same chat, all messages are kept. After the first time it also syncs once a day while TalkVerse is open, or the next time it opens. API keys are never sent, and nothing is sent to a repository that is public. What you delete stays in the repository's older versions.

On the same page you can put a list of contacts with your levels in a second, public repository. You choose who is on it, and it only changes when you press the button. Chats, memories, pictures and voices are never on it.

The files are described at the top of `src/companion/github.py`.

## The Android app

**Keys on another device:** start the copy on your computer with `talk --here` and open **Settings, Backup, Set up another device**. It saves a small file with your AI, voice and picture keys, locked with a password you choose, and the voice everyone has. Open it on the other device under **Settings, Backup, Choose the file**. The online copy cannot make or open such a file.

`android/` holds an app that opens your online TalkVerse. The address is `home` in `android/app/src/main/res/values/words.xml` and can be changed in the app under **Settings, Use on your phone**. After you sign in it has the same chats, settings and keys. It needs Android 10 or newer. To make the app file, install the [Android command line tools](https://developer.android.com/tools), set `ANDROID_HOME`, `TALKVERSE_KEYSTORE` and `TALKVERSE_KEYSTORE_PASSWORD`, raise `versionCode` in `android/app/build.gradle`, and run `./gradlew assembleRelease` there. Keep the signing key out of the project, and keep it safe: a phone only takes an update signed with the same one.

### The Android app that needs nothing else

`android/phone` is a second app, "TalkVerse Phone". It has the whole program inside, so there is no computer, Vercel or database behind it. Chats stay on the phone, and API keys are put in there once and kept encrypted by Android. Replies, voices and pictures still come from the online services. Both apps can be on one phone, and they do not share chats by themselves:

- **Settings, Backup** makes one ZIP file with everything except the keys, and puts such a file together with what is there. The copy on a computer and the online one have the same page.
- **Settings, GitHub** syncs with the same private repository as your computer. A phone has no Git sign-in, so it asks once for a token that only opens that repository.

- **Settings, Share over Wi-Fi** sends contacts, pictures, voices, keys and chats between the phone and the copy on your computer (`talk --here`), in both directions, while that page is open on both. The first time you type a code from the phone on the computer. Everything is locked with a key made from that code, and only the phone and that computer have it. Nothing is deleted on either side. Some public and guest networks keep devices apart, and then the phone is not found.

Android pauses an app some time after you leave it. Until then new messages show as notifications.

To make the app file, run `android/wheels/build.sh` (it builds the four Python packages that have no Android version on PyPI, and needs the Android NDK, Rust, cmake, ninja, uv and Python 3.13), then `./gradlew :phone:assembleRelease` in `android/`, with the same variables as above. For the simulator, run `build.sh x86_64` and add `-Pkinds=x86_64`. After a change in `uv.lock`, bring `android/phone/requirements.txt` up to date too. The app's own address, port 18420, must never change, because the phone keeps the chats under it.

## Or work from a copy of the project

```powershell
git clone -b live https://github.com/ParthGawli37/live-ai-companion
cd live-ai-companion
uv run talk
```

The chat opens at <http://127.0.0.1:8420>. Only your own computer can reach it.

## API keys

Keys you saved in Sentinel for NVIDIA, Groq or OpenRouter are found automatically, whether you used `sentinel keys set` or `setx`. The companion prints which ones it found when it starts, never the keys themselves. **Settings, Replies** shows the last four characters of each key, checks whether it works, and takes a new one. A key saved there is used instead of the one in Sentinel, but not instead of one in `.env`. One saved there in the online copy stays when your computer sends everything again.

To add Gemini, or to use a different key here, create a `.env` file (see `.env.example`) in the project folder, or in `.companion` if you use the one-word start. Keys in `.env` win over Sentinel's.

## Add a contact without typing it all

Open **New contact**, type a name and press **Fill in for me**. You get a list of everyone with that name, real and fictional, with their picture and the film or show they are from. Add the film or show to narrow it. Tap the right one, and how they talk, think and text, their accent, voice and own mind are filled in. Read it through, because an AI writes it, and change what you like before you save.

Photos of them appear under **Pictures**. Tap the ones you want, press **Upload** for your own, or use both: with more than one, they take turns as the profile picture. **Frame the face** moves and zooms the one that shows. **Choose a picture**, and **Change picture** on someone's page, can also find photos, draw a character, or paste a picture you copied in your browser.

- **Where it looks:** Wikipedia, Wikidata, Wikiquote and Wikimedia Commons, straight from your browser. Only the name and the film or show go there. What is found goes to the chat service you chose, in one request.
- **Limits:** the photos found are only ones with a free licence, and their makers are named under **Photo credits** in Settings. Few characters have any, so upload, paste or draw those. Nobody real is ever drawn, and nobody real under 18 is looked up. Parts of an article about private life, health or politics are left out.

The code is in `src/companion/research.py` and `static/lookup.js`.

## Voice calls

Press the phone at the top of a chat and talk. It answers aloud, and stops when you talk over it. What was said is added to the chat. Headphones make interrupting more reliable.

Groq turns your speech into text and [Fish Audio](https://fish.audio) speaks the replies. Get a Fish Audio API key at <https://fish.audio/app/api-keys>, then save it in **Settings, Voices**. It is checked, works at once and is kept in Windows Credential Manager. `setx FISH_API_KEY "your key"` or a line in `.env` work too, after starting from a new terminal. Without that key, or when its free limit is reached, you can only read what they say. Your computer's built-in voice never speaks for them.

- **Cost:** the app asks for `s3-pro-free`, which Fish Audio lists at $0 with fair-use limits. Fish Audio says it answers a model name it doesn't know with a paid model, so if you want to be sure you never pay, don't add credit to your account.
- **Free listening:** Groq lists 100 requests a day for each of the two models used here. Each time you speak uses one.
- **Voices:** everyone has a voice of their own. `personalities/_voices.toml` says how each of them should sound: gender, age, accent, pitch, manner and speaking style. The first time the app has a key, it looks through Fish Audio's voices made from a written description, gives each person a different one that fits, and keeps those. It skips any that mention the person or an actor who plays them, so it doesn't copy a real person's voice. **Settings, Voices** lists everyone with their voice ID. Someone you add gets a voice from the description you give, and if Fish Audio removes a voice, that person gets another. To choose one yourself, open someone's chat, press the three dots, then **Change voice**. Paste a Fish Audio voice ID or link, press **Test code** to hear it and **Save** to keep it. It stays through restarts and updates. **Test voice** on the same page plays the voice they have now. Voices that Fish Audio marks as designed work for everyone. For a fictional or original character you can also use another voice, once you say that it is your own, that the speaker gave you permission or that you have a licence. Copies of well-known people, actors and characters are refused either way; to spot them, the app looks up the voice's title and tags on Wikipedia. People based on someone real only get designed voices, and so does `voice_id` in a file.
- **Privacy:** calls go through online services, so they are off while **This computer** is chosen.

If it cuts you off, raise `pause_ms` under `[voice]` in `config.toml`. If you don't speak English on calls, change `language` there.

## Voice messages

When the box is empty, the round button is a microphone: press it, talk, then send or bin the recording. Groq writes your message down so they can answer it. They can send voice messages too, when you ask or when they feel like it, in the same Fish Audio voices as calls. Each one is made once and its sound is kept, in `voice-messages` in the app's folder and in your browser, so playing it again doesn't use Fish Audio. If the sound can't be made, the message shows its words and the reason, and gets its sound later. "Show text" shows the words.

Recordings are saved in your browser and deleted when you clear the chat. Each one you send uses one of the free listening requests above. Like calls, voice messages are off while **This computer** is chosen.

## Pictures and documents

The paperclip next to the box sends photos, documents and videos, up to 4 MB each, which is what the free Vercel plan can carry. You can also paste a picture or drop files on the chat. Photos are made smaller first, which also removes the place they were taken.

- **They look and read.** Photos, scanned pages, PDF, Word, Excel, PowerPoint, OpenDocument, e-books, web pages, text and code. Sound files are written down by Groq. Of a video or a ZIP they only see the name, or the list of what is inside.
- **They make their own.** Ask anyone for a PDF, Word, Excel, PowerPoint, CSV, text, web or code file, or for a picture. They write it in their own way from what you talked about. Now and then they share something by themselves, in groups too.
- **You can** open, save, forward, star and pin files, or share them to other apps such as WhatsApp.

Files are kept in your browser, and in your Neon database when you use the online copy. They go when you delete the message or the chat. A photo or document is sent to the service that answers.

**Pictures need a free Cloudflare key.** Settings, under **Pictures**, says how to get it. The free plan makes about 95 a day (checked on 29 December 2026) and then stops until the next day. Nobody real is ever shown. Characters from films and shows appear as drawn cartoon or comic art, recognisable by their outfit and setting and not by an actor's face.

With **This computer** chosen, documents are made and read there and pictures are not made.

## Status

People post short updates now and then, under **Status** in the bar on the left. An update disappears after 24 hours, and replying to one opens that person's chat. Who posts, how often and about what depends on the person: set `posts` and `posts_about` in a personality file, or **How often they post a status** when you add someone. Nobody posts every day.

Updates are written only while the app is open, a few people in one request, which comes to a few requests a day. Turn them off under **Settings, Chats**.

Some updates come with a new picture that AI draws: a character in a new scene and pose, or for someone based on a real person a scene with nobody in it. That is at most four a day, needs the Cloudflare key, and can be turned off in Settings, under Chats. **Post a new Status picture** on a contact's page makes one at once. For a character with drawings saved under Pictures, new ones are made after those drawings; click a drawing to switch that off. Saved photos only go up as they are, and so does everything saved for a real person. **Post a saved picture to Status** puts one up at once.

## Levels and memories

Click the name at the top of a chat to open their profile. Their status window shows your level, the XP on the way to the next one, and five gauges: trust, familiarity, respect, compatibility and affection. They move after every reply, up and down. Each personality judges what you said in their own way, so the same message can please one and annoy another. Familiarity comes from talking and from what they learn about you, and only grows. Being away costs nothing. **View relationship history** lists what moved it and why.

You start at level 0 and climb through ten levels: Stranger, Acquaintance, Familiar, Friendly, Close Friend, Trusted Companion, Confidant, Inner Circle, Special Bond, and a last one that is called Soulmate, Ultimate Bond or, for people based on someone real, Legendary Bond. With them it takes twice as long from level 6 on. A level changes how they talk to you and brings [rewards](#rewards) that you keep. Small extras, such as chat colours, a nickname or a ring around their picture, close again if you drop below their level. Every level is about friendship, except with the two characters below.

There is room for three Soulmates and three Legendary Bonds at a time. When the places are taken, the next person waits at level 9 until you give one up on that person's profile, or until someone drops a level.

**Liora and Vesna** are original adult characters, made for this app. If you treat them well, a light romance can grow from level 6 on. Liora warms up easily. Vesna is guarded: she takes twice as long, has a mood of the day, cools off fast and counts lazy replies against you. Real people and characters from shows, comics and films always stay friends.

**What they remember** is listed on the same page. Press the cross to make them forget one thing, or **Reset relationship** to start again from level 0. Something they forgot can come back while it is still in the chat, so delete the message too.

Levels and memories are saved in your browser, like your chats. They are sent along with your messages, so the service that answers sees them. The model scores you in a hidden line of its normal reply, so this uses no extra requests. When a model leaves that line out, simple rules in the app score your message instead, and keep a sentence in which you told something about yourself.

## Groups

Press **New chat**, then **New group**, pick two to twenty personalities and give the group a name. There are no ready-made groups. Everyone in it is a separate agent: whoever answers thinks and writes alone, with only their own mind, memories and plans, after reading what the others wrote. One or two of them answer, at the speed of someone typing on a phone, and the rest react or stay quiet. Tell them to stop or slow down and they wait for you, then stay calmer until you say "go on" or half a day has passed. If you go quiet with the group open, one of them may write once more after a few minutes. Ask for real help, such as a plan, a choice or a problem to solve, and one works it out while another checks it from their own way of thinking, without side jokes. Say "debate" with a subject, and three of them take the side their own mind leads to and answer each other. Say a name to ask one of them. Click the group's name at the top to change or delete it.

The phone button in a group starts a group call. Everyone is on it, each with a voice of their own when Fish Audio has enough that fit, and the one speaking lights up.

In a group of more than four, up to four are around for each message: whoever you ask by name, those already talking, those whose subject it is, and those who have been quiet longest. The others join in over time.

Each person who answers uses one request, so a message usually takes one or two, a request for help two, and a debate four. When one free service needs a break, the next person writes with another one. Carrying on uses one or two more. Turn that off with **They can text first** in Settings. In a call, each time you speak uses one listening request, as in a call with one person. If nobody speaks for a few seconds they go on by themselves, at most twice in a row.

## Discussions, meetings and conferences

Press **New chat**, then **New discussion, meeting or conference**, or start one from the menu of a group you already have. Give it a topic and pick two to eight people.

- **Discussion**: everyone argues freely. After twelve turns without you they wait for you to say something or press **Continue**.
- **Meeting**: someone leads it towards your goal. Near the end the lead proposes a plan and everyone says whether they are in. **Decide now** gets there sooner.
- **Conference**: a host opens it, then each speaker gives a short talk, answers a question from the audience, and has twenty seconds for yours.

Write or send a voice message at any time. Whoever you name answers first, and nothing new appears while you type. Each one ends with notes in the chat, such as the decisions and who does what, and the group remembers them afterwards.

Every turn is written by one character alone, with only their own personality, opinion and private thoughts. They work out where they stand before it starts, and say after each turn whether they changed their mind. How much they care, how firm they are and whom they clash with decides who speaks next. Press the bar above the chat to see what everyone thinks. What someone based on a real person argues is the AI's guess, not that person's view.

This uses one request for each turn and two more for the preparation and the notes. When the free services need a break, it waits and goes on by itself. It stops while the page is out of sight. With **Say it out loud**, turns are also spoken as voice messages.

## Rewards

Each new level with someone brings two rewards. A button in the chat opens them, and everything is kept under **Rewards** in the bar on the left, also if the level drops or you reset the relationship.

- **A card at every level**, from common to legendary, with something they really said in your chats. No two cards are alike: each has its own pose, angle and place (`src/companion/static/deals.js`). Characters are drawn in code (`src/companion/static/figures.js`). Real people get a mix of cartoons and openly licensed photos from `personalities/cards`.
- **A place you build together** at levels 1, 4, 7 and 10: a lab, a ship, a flat. Put something in it, and they answer with something of their own.
- **Adventures** at levels 2, 5 and 8: a short story you play with them. You choose four times, and each ending you find is saved.
- **Powers** at levels 3, 6 and 9: something they are good at, such as Sheldon's logic check. Every answer is saved.

They remember your adventures and your place in the chat. Opening new rewards takes one request however many there are, an adventure takes five, and a power or a new thing in the place takes one. Cards need no request to appear: without a service, the app picks the moment itself.

What each person has is in [`personalities/_rewards.toml`](personalities/_rewards.toml). People you add get rewards made from how they think. To write your own, put a file with the same name in `.companion\personalities` in your home folder.

## Personalities

Each personality is a contact with a chat of its own, and an agent of their own. All of them start from the same empty template, with a place for each part of thinking: what they notice first, how they reason, plan, decide and debate, what they want and what they tend to miss. What fills those places is different for everyone and shared with nobody. They also keep plans of their own, such as asking how your exam went. Their contact page shows all of it, and the cross drops a plan.

**Add someone:** press **New chat**, then **New contact**. A name and how they talk are enough. That makes a new agent from the empty template. Fill in **Their own mind** yourself, or leave it empty, and the app works out the rest from your description with one request. If you base them on a real person or a character, say so there, so the app can label them as an AI and tell the model to be honest about it.

**Delete someone:** open their chat and click their name at the top. This works for the ones that came with the app too, and they stay gone after an update. Their chat is kept, and **Settings, Privacy, Deleted contacts** brings both back. Someone you added can also be deleted forever there. The pencil there changes someone you added.

What you add or delete is kept in `.companion\personalities` in your home folder.

**With files instead:** each one is a small text file in [`personalities`](personalities): how they think, how they talk, their accent, how they text and an example. Edits apply to your next message; reload the page to see a new file. To add your own, copy `_template.toml`, rename it and fill it in. There is no limit. With the one-word start, put your files in `.companion\personalities` in your home folder.

**Your own pictures:** open a chat and click the name at the top. **Change picture** puts a new one up at once. Under **Pictures** you can save up to 60 for each person: choose files, drag them in or paste them. They take turns as the profile picture, every one to three days, and most of that person's status updates then come with one. Click a picture to use it for only one of the two, to add a note for its caption, to crop it or to keep it as the profile picture. The pictures stay in `.companion/pictures` in your home folder (and in your online copy, if you use it). Pictures of real people are never sent to an AI service. One of a character is sent once to the service that answers, to see whether it is a drawing, and drawings also go to Cloudflare to make new pictures. Captions are written from your note alone.

**Built-in pictures:** put a picture next to the personality file with the same name, such as `alex.jpg` for `alex.toml`. `.png`, `.webp` and `.svg` work too, and square ones fit best. Your own picture also replaces one that came with the app. Without a picture, the first letter of the name is shown.

The photos that came with the app are openly licensed. They were only cropped and made smaller, and each keeps its own licence. Credits are in [`_pictures.toml`](personalities/_pictures.toml) and in the app under **Settings, Help**.

Personalities based on real people (`inspired_by`) are AI impressions, not the person. The app always tells the model to say so if asked and not to invent quotes or private details. Fictional characters are labelled as characters. The example lines in the files were written for this project.

The rules for good company and for texting that everyone shares are `system_prompt` and `texting` in `config.toml`.

## What it runs on

Routes in `config.toml` are tried from top to bottom. If one is out of quota, down or slow to start, the next answers and the failed one rests for a while. Reorder or edit them freely.

| Route | Reported free limit (24 Dec 2026) | Key |
| --- | --- | --- |
| Groq | about 100 requests a day | <https://console.groq.com/keys> |
| Gemini | about 500 requests a day | <https://aistudio.google.com/apikey> |
| NVIDIA | varies | <https://build.nvidia.com> |
| OpenRouter | 50 requests a day | <https://openrouter.ai/keys> |
| This computer | none | none |

Limits change often and depend on your account. Free services may keep what you send: Google says it uses free-tier Gemini chats to improve its products. For anything private, choose **This computer** under **Settings, Replies**. That choice never falls back to an online service.

### The model on your computer

Install [Ollama](https://ollama.com/download), then run `ollama pull qwen3.5:4b` (about 3.5 GB). For a smaller or larger model, pull it and change `model` in the last block of `config.toml`.

## Development

```powershell
uv run pytest   # set TALKVERSE_TEST_DB to an empty Postgres database to test the online part too
uv run ruff check .
```
