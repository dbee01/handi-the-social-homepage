/*
 * Copyright (c) 2026 Handi Homepage
 * This file is part of HandiHomepage and is released under the GNU General Public License v3.0.
 * See the LICENSE file in the repository root for full details.
 */

// ple/lang/en.js — English language strings
var LANG = {
  // Header
  brandName: "Handi Homepage",
  instructions: "Instructions",
  instructionsText: 'Configure your private personal homepage here. Click the <i class="fa-solid fa-circle-info" style="color: #000"></i> help button on each homepage element (next screen) to learn more.',
  sitePackHint: "Do you have a Site Pack? Scroll to bottom of page. Remember to click the checkbox at the bottom of the page to proceed.",

  // Help tips
  tipUnlock: "Unlock sound: press the red lock icon to unlock module controls",
  tipMute: "Mute all: press the speaker icon to silence all dashboard sound",
  tipSettings: "Settings: press the settings icon to configure the dashboard",
  tipSafeSearch:
    "Safe search: enter a search term to find content in a privacy-friendly environment",
  tipStayAwake: "Stay awake: press the sun icon to keep the screen awake",
  tipHelp: "Help: press the 'i' info button to get the info on any element",

  // Theme selector
  selectTheme: "\uD83C\uDFA8 Select your theme",
  selectLanguage: "<i class='fa-solid fa-language'></i> Select your language",
  themeEssential: "Essential",
  themeEssentialDesc: "High contrast &amp; large type",
  themeTechie: "Techie",
  themeTechieDesc: "Green phosphor terminal",
  themeBlossom: "Blossom",
  themeBlossomDesc: "Soft pinks &amp; light blues",
  themeCampus: "Campus",
  themeCampusDesc: "Bold yellow &amp; black",

  // Element selector
  selectModules: "\uD83D\uDD27 Select your elements",
  freeModules: "\uD83C\uDD93 FREE ELEMENTS",
  premiumModules: "\uD83D\uDC8E PREMIUM ELEMENTS",

  // Consent
  consentText:
    'I agree to the <a href="https://handihomepage.com/privacy">Privacy Policy</a> and <a href="https://handihomepage.com/terms">Terms &amp; Conditions</a>',

  // Buttons
  btnReset: "\u27F3 Reset",
  btnPremium: "<i class='fa-solid fa-star'></i> Add Premium (7 day trial)",
  btnSubmit: "\u2713 Submit",
  btnSitePack: "\uD83D\uDCE6 Load Site Pack",
  btnAdd: "<i class='fa-solid fa-xmark'></i>",
  btnRemove: "<i class='fa-solid fa-check'></i>",
  btnDisabled: "<i class='fa-solid fa-minus'></i>",
  labelPremium: "PREMIUM",

  // Alerts
  alertConsentModules:
    "\u26A0\uFE0F Please accept the Privacy Policy to add or remove Premium elements.",
  alertConsentReset: "\u26A0\uFE0F Please accept the Privacy Policy to reset.",
  alertConsentApply: "\u26A0\uFE0F Please accept the Privacy Policy to apply.",
  alertResetDone:
    '\u2713 Reset complete! Click "Apply to dashboard" to save changes.',

  // Element names
  modules: {
    gallery: { name: "Gallery", desc: "Photos" },
    music: { name: "Player", desc: "Your playlists" },
        cast: { name: "Cast", desc: "Podcast player" },
        radio: { name: "Radio", desc: "Radio stations" },
    news: { name: "News", desc: "Top headlines" },
    social: { name: "Social", desc: "Mastodon feed" },
    calendar: { name: "Calendar", desc: "Reminders" },
    chat: { name: "Chat", desc: "Messaging" },
    phone: { name: "Phone", desc: "Free calls" },
    live_bus: { name: "Live Bus", desc: "Bus times" },
    emergency_alert: { name: "Location", desc: "Share location" },
    weather: { name: "Weather", desc: "Forecast" },
    task: { name: "Tasks", desc: "To-do list" },
    support: { name: "Support", desc: "Support links" },
    llm: { name: "LLM", desc: "Private AI chat" },
    flip: { name: "Flipboard", desc: "Curated news" },
    lemmy: { name: "Lemmy", desc: "Community feeds" },
    email: { name: "Email", desc: "Unread inbox" },
    newsletter: { name: "Newsletter", desc: "Email digest" },
    sports: { name: "Sports", desc: "Live football" },
    events: { name: "Events", desc: "What's on near you" },
    fitness: { name: "Fitness", desc: "Workouts & nutrition" },
    "github-user": { name: "GitHub Activity", desc: "Handi activity" },
    "github-repo": { name: "GitHub Repo", desc: "Repository feed" },
    "handi-phone": { name: "Handi Phone", desc: "Free browser-to-browser calls" },
    "sim-phone": { name: "SIM Phone", desc: "Calls to any phone (WebRTC)" },
    channel1: { name: "Channel 1", desc: "Atom/RSS feed" },
    channel2: { name: "Channel 2", desc: "Atom/RSS feed" },
    channel3: { name: "Channel 3", desc: "Atom/RSS feed" },
    channel4: { name: "Channel 4", desc: "Atom/RSS feed" },
  },

  // Dashboard component strings
  d_loading: "Loading...",
  d_noData: "No data available.",
  d_error: "Failed to load.",
  d_retry: "Retry",
  d_changeSource: "Change source",
  d_changeServer: "Change server",
  d_chooseAnother: "Choose another source",
  d_scrollUp: "Scroll Up",
  d_scrollDown: "Scroll Down",
  d_scrollLeft: "Scroll left",
  d_scrollRight: "Scroll right",
  d_more: "More",
  d_less: "Less",
  d_website: "Website",
  d_help: "Help",
  d_selectFeed: "Select a news source",
  d_selectServer: "Select a Mastodon server",
  d_selectCountry: "Select country",
  d_browseStations: "Select a country above to browse stations",
  d_configureNews: "Configure NEWS element",
  d_configureSocial: "Configure SOCIAL element",
  d_uploadImages: "Load Images",
  d_imagesLoaded: "images loaded",
  d_musicLoaded: "music files loaded",
  d_addImages: "Add Images",
  d_noImages: "No images in gallery.",
  d_fullScreen: "Full Screen",
  d_reduce: "Reduce",
  d_pause: "Pause",
  d_play: "Play",
  d_pasteIcal: "Paste iCal URL...",
  d_save: "Save",
  d_changeUrl: "Change URL",
  d_refresh: "Refresh",
  d_noCalendar: "No calendar configured.",
  d_todaysEvents: "Today's Events",
  d_minWarning: "min warning",
  d_on: "Alerts On",
  d_off: "Alerts Off",
  d_noEventsToday: "No events scheduled for today.",
  d_eventsTomorrow: "event(s) tomorrow.",
  d_lastSynced: "Last synced:",
  d_totalEvents: "total events in feed",
  d_untitledEvent: "Untitled Event",
  d_noStation: "No station playing",
  d_radioLocked: "Radio is locked – unlock to play",
  d_radioLockedShort: "Radio locked",
  d_connecting: "Connecting to",
  d_nowPlaying: "Now playing:",
  d_paused: "Paused:",
  d_playbackFailed: "Playback failed",
  d_streamUnavailable: "Stream unavailable",
  d_cannotPlay: "Cannot play this station",
  d_tryAnother: "Try another source.",
  d_tryAnotherServer: "Failed to load. Try another server.",
  d_untitled: "Untitled",
  d_chooseServer: "Choose another server",
  d_dateUnknown: "Date unknown",

  // Music player
  d_ready: "Ready",
  d_playing: "...playing",
  d_paused: "Paused",
  d_locked: "Locked",
  d_playerLocked: "Player locked – unlock to play",
  d_musicLoadFailed: "Failed to load music library.",
  d_musicStorageBlocked:
    'Your browser blocks storage. Check Firefox settings → Privacy → make sure "Never remember history" is OFF.',
  d_noMusic: "No music loaded.",
  d_addMusicSettings: "Add Music in Settings",
  d_loadMusic: "Load Music",
  d_playbackAborted: "Playback aborted",
  d_networkError: "Network error",
  d_fileCorrupted: "File corrupted or unsupported format",
  d_formatNotSupported: "Format not supported",
  d_unknownError: "Unknown error",
  d_cannotPlayFile: "Cannot play file",
  d_cannotPlayStream: "Cannot play live stream",
  d_cannotResume: "Cannot resume",
  d_invalidFile: "Invalid file",

  // Phone
  d_noContacts: "No contacts saved.",
  d_addContacts: "Add Contacts in Settings",
  d_caregiver: "Caregiver",
  d_freeCall: "Free call",
  d_videoCall: "Video call",
  d_incomingCall: "Incoming call",
  d_accept: "Accept",
  d_decline: "Decline",
  d_online: "Online",
  d_offline: "Offline",
  d_yourHandle: "Your Handi CallID",
  d_pickHandle: "Claim handi phone name",
  d_claim: "Claim",
  d_inCall: "In call",
  d_mute: "Mute",
  d_unmute: "Unmute",
  d_volume: "Volume",
  d_hangup: "Hang up",

  // Click-to-call
  d_selectDevices: "Select Devices",
  d_microphone: "Microphone",
  d_speaker: "Speaker",
  d_camera: "Camera",
  d_cancel: "Cancel",
  d_apply: "Apply",
  d_micMuted: "Your microphone is muted",
  d_default: "Default",
  d_applyingDevices: "Applying devices...",
  d_devicesUpdated: "Devices updated",
  d_deviceSwitchFailed: "Device switch failed",
  d_ringing: "Ringing...",

  // Emergency / Location
  d_share: "SHARE",
  d_send: "Send",
  d_locationShared: "Someone shared their location with you.",
  d_location: "Location",
  d_time: "Time",
  d_noTrustedContacts: "No trusted contacts saved.",
  d_locate: "LOCATE",
  d_mobileOnly: "mobile only",
  d_shareLocked: "Share button is locked – unlock to activate.",
  d_shareConfirm:
    "Share your location? This will send your current location to your trusted contacts.",
  d_shareCancelled: "Share cancelled.",
  d_gettingLocation: "Getting your location (please allow precise location)...",
  d_geolocationUnsupported: "Geolocation is not supported by your browser.",
  d_locationNotIreland: "The location we received",
  d_notIreland: "does not appear to be in Ireland.",
  d_impreciseGps:
    "This may be because your browser could not get a precise GPS fix",
  d_sendAnyway: "Do you still want to send your location?",
  d_shareCancelledInaccurate: "Share cancelled – location inaccurate.",
  d_sendingTo: "Location obtained. Sending to",
  d_contacts: "contact(s)...",
  d_sent: "Location sent to",
  d_failed: "Failed:",
  d_viewOnOsm: "View shared location on OpenStreetMap",
  d_sendFailed: "Failed to send location. Check network or contact numbers.",
  d_permissionDenied:
    "Location permission denied. Please allow precise location in your browser settings.",
  d_positionUnavailable:
    "Location information unavailable. Please check your GPS or try again.",
  d_timeout:
    "Location request timed out. Please move to an area with better GPS signal.",
  d_unknownGeoError: "Unknown geolocation error.",

  // Chat
  d_new: "New!",
  d_errorLabel: "Error",
  d_noMessages: "No messages yet",
  d_refresh: "Refresh",
  d_configureSettings: "Configure in Settings",
  d_loadingMatrix: "Loading Matrix rooms...",
  d_matrixNotConfigured: "Matrix chat not configured.",
  d_noChatRooms: "No chat rooms configured.",
  d_invalidRoom: "Invalid Room",
  d_couldNotResolveRoom: "Could not resolve room",
  d_encryptedMessage: "🔒 Encrypted message",

  // Calendar
  d_noCalendar: "No calendar configured.",
  d_save: "Save",
  d_loadingCalendar: "Loading calendar...",
  d_calendarFailed: "Failed to load calendar.",
  d_youHave: "You have",
  d_untitledEvent: "Untitled Event",

  // Bus
  d_noBusRoutes: "No bus routes configured.",
  d_departure: "Departure",
  d_return: "Return",
  d_changeDirection: "Change Direction",
  d_noUpcoming: "No upcoming",
  d_live: "Live",
  d_scheduled: "Scheduled",
  d_due: "Due",
  d_departureTime: "Departure Time",
  d_destinationTime: "Destination Time",
  d_arrival: "Arrival",

  // Task
    d_tasks: "Tasks",
    d_taskTitle: "Task title",
    d_taskDesc: "Description (optional)",
    d_noLabel: "No label",
    d_labelName: "Label name",
    d_addSubtask: "Add subtask",
    d_addTask: "Add Task",
    d_noTasks: "No tasks yet",
    d_subtask: "Subtask",
    d_delete: "Delete",
    d_edit: "Edit",
    d_updateTask: "Update Task",
    d_taskDeleted: "Task deleted",
    d_undo: "Undo",

    // LLM
    d_llm: "Tech Support",
    d_llmSelect: "Select model...",
    d_llmLoad: "Load",
    d_llmLoaded: "Loaded",
    d_llmClear: "Clear chat",
    d_llmEmpty: "Enter your tech support queries below. Never enter personal details including passwords, pins etc.",
    d_llmPlaceholder: "Ask something...",
    d_llmSend: "Send",
    d_llmDownloading: "Downloading",
    d_llmFailed: "No compatible GPU found. WebGPU requires Chrome 113+ or Edge 113+. Visit webgpureport.org to check your browser.",
    d_llmNoWebgpu: "WebGPU not available. Requires Chrome 113+ or Edge 113+.",
    d_llmYou: "You",
      d_llmHelpTitle: "Tech Support",
      d_llmHelpBody: "Get simple, step-by-step help on everyday tasks.",
      d_llmHelpAsk: "Type a question and press Send for a step-by-step answer.",
      d_llmHelpChips: "Tap a quick-question button to get instant help on a common topic.",
      d_llmHelpVoice: "Tap the microphone to speak your question instead of typing.",
      d_llmHelpShot: "Tap the camera to attach a screenshot of a problem and have it read for you.",
      d_llmHelpOk: "Got it",

      d_noCast: "Load your podcasts here",
        d_loadCast: "Load Podcasts",
        d_loadCastFn: "Load Podcasts",
        d_castLoadFailed: "Failed to load podcast library.",
                d_castStorageBlocked: 'Your browser blocks storage. Check Firefox settings → Privacy → make sure "Never remember history" is OFF.',

                // Support
                d_configureSupport: "Configure in Settings.",
                d_noSupport: "No support links configured.",

                // Flip (Flipboard)
                d_flipConfigure: "Add a Flipboard profile or topic URL in Settings.",
                d_flipEmpty: "No flips found.",

                // Lemmy
                d_lemmyConfigure: "Add a Lemmy server and community in Settings.",
                d_lemmyEmpty: "No posts found.",

                // Email
                d_emailConfigure: "Add your inbox RSS feed URL in Settings.",
                d_emailEmpty: "No unread emails.",

                // Newsletter
                d_newsletterEmpty: "No newsletter items found.",
                d_newsletterConfigure: "Add a newsletter feed URL in Settings.",
                d_newsletterLoad: "Load Newsletter",

                // Channels
                d_channelEmpty: "No items found.",
                d_channelConfigure: "Add an Atom/RSS feed URL in Settings.",
                d_channelLoad: "Load Channel",
                d_channelInvalid: "Could not load this feed. Check the URL is a valid Atom/RSS feed.",

                // Sports
                d_sportsNoKey: "Live sports is not configured on the server.",
                d_sportsNoKeyHint: "Add APISPORTS_KEY to the server's .env and restart.",
                d_sportsError: "Could not load today's fixtures.",
                d_sportsNone: "No fixtures today.",
                d_sportsToday: "Today",

  // Fitness
  d_fitnessWeight: "Weight",
  d_fitnessWorkouts: "Workouts",
  d_fitnessNutrition: "Nutrition",
  d_fitnessGallery: "Gallery",
  d_fitnessNoKey: "Add your wger API key to see your fitness data.",
  d_fitnessNoKeyHint: "Open Settings → Fitness, and paste your permanent wger token.",
  d_fitnessBadKey: "Your wger API key was rejected.",
  d_fitnessBadKeyHint: "Check the token in Settings → Fitness and try again.",
  d_fitnessOffline: "Can't reach wger.de right now.",
  d_fitnessOfflineHint: "Check your internet connection and try again.",
  d_fitnessNoWeight: "No weight measurements yet.",
  d_fitnessWeightHint: "Body weight over time",
  d_fitnessEntries: "entries",
  d_fitnessNoWorkouts: "No workouts logged yet.",
  d_fitnessWorkoutSession: "Workout",
  d_fitnessNoNutrition: "No nutritional diary entries yet.",
  d_fitnessDailyTotals: "Daily totals",
  d_fitnessNutritionEnergy: "Energy per day",
  d_fitnessNutritionMacros: "Macro breakdown",
  d_fitnessNutritionHistory: "Daily diary",
  d_macroProtein: "Protein",
  d_macroCarbs: "Carbs",
  d_macroFat: "Fat",
  d_fitnessNoGallery: "No progress photos yet.",

  // GitHub
  d_githubUserEmpty: "No activity yet.",
  d_githubUserViewProfile: "Open GitHub",
  d_githubUserError: "Could not load the GitHub feed.",
  d_githubRepoEmpty: "No activity yet.",
  d_githubRepoViewRepo: "Open repository",
  d_githubRepoError: "Could not load the repository feed.",

        // Weather
  d_weatherDisabled: "Weather module disabled.",
  d_enableWeather: "Enable in Settings → Weather",
  d_loadingWeather: "Loading weather...",
  d_notFound: "not found",
  d_noWeatherData: "No weather data available",
  d_weatherFailed: "Failed to load weather",
  weather_0: "☀️ Clear",
  weather_1: "🌤️ Clear",
  weather_2: "⛅ Cloudy",
  weather_3: "☁️ Overcast",
  weather_45: "🌫️ Fog",
  weather_48: "🌫️ Fog",
  weather_51: "🌧️ Drizzle",
  weather_53: "🌧️ Drizzle",
  weather_55: "🌧️ Drizzle",
  weather_61: "🌧️ Light rain",
  weather_63: "🌧️ Rain",
  weather_65: "🌧️ Heavy rain",
  weather_71: "🌨️ Light snow",
  weather_73: "🌨️ Snow",
  weather_75: "🌨️ Heavy snow",
  weather_80: "🌧️ Showers",
  weather_81: "🌧️ Showers",
  weather_82: "🌧️ Heavy showers",
  weather_85: "🌨️ Snow showers",
  weather_86: "🌨️ Heavy Snow",
  weather_95: "⛈️ Thunderstorm",

  // Settings
  s_settings: "Settings",
  s_resetAll: "Reset All",
  s_saveExit: "Save & Exit",
  s_freeElements: "Free Elements (share)",
  s_weatherLocation: "Weather Location",
  s_location: "Location",
  s_country: "Country",
  s_detectLocation: "Detect My Location",
  s_slideshowSpeed: "Slideshow speed",
  s_autoStart: "Auto-start",
  s_yes: "Yes",
  s_no: "No",
  s_gallery: "Gallery",
  s_loadImages: "Load Images",
  s_musicPlayer: "Music Player",
  s_defaultVolume: "Default volume",
  s_defaultShuffle: "Default shuffle",
  s_off: "Off",
  s_on: "On",
  s_loadMusic: "Load Music",
  s_radio: "Radio",
  s_defaultCountryFilter: "Default Country Filter",
  s_selectCountry: "-- Select country --",
  s_news: "News",
  s_rssFeed: "RSS Feed",
  s_defaultPageSelector: "— Default (page selector) —",
  s_refreshMinutes: "Refresh interval (minutes)",
  s_maxArticles: "Max articles",
  s_events: "Events",
  s_eventType: "Event type",
  s_eventTypes: "Event types",
  s_travelDistance: "Travel distance",
  s_socialMedia: "Social Media",
  s_mastodonServer: "Mastodon Server",
  s_trendingLimit: "Trending limit",
  s_chatMatrix: "Chat (Matrix)",
  s_homeserver: "Homeserver",
  s_username: "Username",
  s_password: "Password",
  s_room: "Room",
  s_refreshInterval: "Refresh interval",
  s_premiumElements: "Premium Elements (private)",
  s_liveBusTracker: "Live Irish Bus Tracker",
  s_route: "Route",
  s_busRoute: "Bus Route",
  s_departureStop: "Departure Stop",
  s_selectRoute: "-- Select Route --",
  s_destinationStop: "Destination Stop",
  s_route3Optional: "Route 3 (optional)",
  s_phone: "Phone",
  s_premium: "Premium",
  s_contacts: "Contacts",
  s_add: "Add",
  s_locationShare: "Location Share",
  s_locationShareNote:
      "Location sharing is configured per contact in the Phone module above",
    s_support: "Support",
    s_supportImage: "Image",
    s_supportLoadImage: "Upload Image",
    s_supportTitle: "Image Title",
    s_supportLink: "Link URL",
    s_supportDesc: "Description (max 300 words)",
  s_calendar: "Calendar",
  s_calendarIcsLink: "Calendar ICS Link",
  s_notificationTime: "Notification time",
  s_getIcsLink:
    'Get ICS link from Proton Calendar → Settings → Calendars → "Link for viewing"',
  s_freeTrial: "✨ Try Premium",

  // Module help texts
  h_gallery:
    "<strong>Gallery</strong><br><br>• Create a Pixelfed account by clicking <a href='https://pixelfed.social' target='_blank'>pixelfed</a>. <br>• Add your pixelfed album URL to <strong>Settings -> Gallery</strong>. <br>• Use <strong>Prev / Next</strong> to browse, <strong>Play/Pause</strong> for slideshow.<br>• Click <strong>Full Screen Gallery</strong> to open the lightbox.",
  h_live_bus:
    "<strong>Live Bus</strong><br><br>• Shows real‑time arrival times for your chosen stop.<br>• Configure routes and stops in <strong>Settings → Live Bus Tracker</strong>.<br>• Click <strong>Refresh Times</strong> to update manually.<br>• Use <strong>Switch Direction</strong> to toggle between stops.",
  h_music:
    "<strong>Music Player</strong><br><br>• Upload MP3 files in <strong>Settings → Music Player</strong>.<br>• Click a track to play – the visualiser responds to sound.<br>• Use <strong>Prev / Next</strong> and the <strong>lock</strong> to prevent accidental changes.<br>• File extensions (e.g., .mp3) are hidden for cleaner display.",
  h_news:
    "<strong>News</strong><br><br>• Fetches the latest headlines from your chosen RSS feed.<br>• Change the feed in <strong>Settings → News</strong>.<br>• Use the <strong>▲ / ▼</strong> buttons to scroll through articles.<br>• Click any headline to read the full story on the source website.",
  h_social:
    "<strong>Social</strong><br><br>• Shows trending links from your Mastodon feed.<br>• Change the instance in <strong>Settings → Social</strong>.<br>• Use <strong>▲ / ▼</strong> to scroll through posts.<br>• Click any link to open it in a new tab.",
  h_radio:
    "<strong>Radio</strong><br><br>• Choose from international radio stations.<br>• Click a station to start streaming – may take a few seconds.<br>• The synthesiser animates while playing.<br>• Use the <strong>lock</strong> (🔒) to disable accidental station changes.",
  h_emergency_alert:
    "<strong>Location Alert</strong><br><br><strong>• Mobile phones only.</strong><br>• Sends an SMS with your GPS location to trusted contacts.<br>• Requires GPS and mobile network (not available on desktop/tablet).<br>• Add contacts in <strong>Settings → Location Share</strong>.<br>• Unlock the button (🔓) then press <strong>SHARE</strong> to send.<br>• Test with your own number first to ensure it works.",
  h_phone:
    "<strong>Friendly Phone</strong><br><br>• One‑tap calling to your saved contacts.<br>• Add contacts with photos in <strong>Settings → Friendly Phone</strong>.<br>• The module is <strong>locked by default</strong> – unlock to enable calls.<br>• Photos help identify contacts at a glance.",
  h_handi_phone:
    "<strong>Handi Phone</strong><br><br>• Free browser-to-browser calls to your saved contacts.<br>• Swap your <strong>Handi CallID</strong> whenever you like so your details stay private.<br>• Connect only with people you know – no strangers can reach you.<br>• It's a safe phone: add contacts with photos in <strong>Settings → Handi Phone</strong> and unlock the module to enable calls.",
  h_sim_phone:
    "<strong>SIM Phone</strong><br><br>• WebRTC calls to any real phone number via the Infobip SIP trunk.<br>• Add contacts in <strong>Settings → SIM Phone</strong>.<br>• Requires a <strong>Premium</strong> subscription.",
  h_github_user:
    "<strong>Github User</strong><br><br>• Add your favourite Github user activity page to see that user's Github activity.",
  h_github_repo:
    "<strong>Github Repo</strong><br><br>• Add your favourite Github repo activity page to see that repo's Github activity.",
  h_fitness:
    "<strong>Fitness</strong><br><br>• Update your Wger.de fitness acitvity app and paste your token on the settings page to monitor your own fitness activity.<br>• Your data goes from Wger to your browser. We do not see it.",
  h_chat:
    "<strong>Chat (Matrix)</strong><br><br>• Create your own Matrix account at <a href='https://app.element.io' target='_blank' rel='noopener'>Element Matrix</a> to start private family or friend chat rooms.<br>• Add room URLs, access token, user ID in <strong>Settings → Chat</strong>.<br>• The module checks for new messages every 30 seconds.<br>• Click the room header to expand and view messages.<br>• New message notifications appear as a red badge.",
  h_events:
      "<strong>Events</strong><br><br>• Events get drawn from Meetup.com. <br>• Add your location and choose your preferred event types. <br>• Add your distance to travel settings. <br>• Click the scroll bars left and right to choose your event. <br>• Click on the event for more info.",
  h_calendar:
      "<strong>Calendar (Proton ICS)</strong><br><br>• Shows today's events from your Proton Calendar.<br>• Get your ICS link from Proton Calendar → Settings → Calendars → 'Share with anyone' → 'Create link'.<br>• Paste the ICS link in <strong>Settings → Calendar</strong>.<br><br><strong>🔔 Alerts:</strong><br>• Notifications are set in your calendar app — e.g. 2 notifications on a calendar event = two alerts on this dashboard.<br>• Toggle alerts On/Off using the button at the top of the calendar.<br><br><strong>⚠️ Important limitations (Proton, not this module):</strong><br>• The ICS feed updates <strong>every 4–16 hours</strong> – new events take time to appear.<br>• Recurring events may not appear correctly.<br><br><strong>💡 Tips:</strong><br>• If an event doesn't appear, wait a few hours and try again.",
  h_channel1:
    "<strong>Channel 1</strong><br><br>• Reads an Atom/RSS feed and shows its entries on your homepage.<br>• Paste a YouTube Playlist URL in <strong>Settings → Channel 1</strong>.<br>• Use the <strong>‹ / ›</strong> buttons to scroll through entries.<br>• Click any entry to open it in a new tab.",
  h_channel2:
    "<strong>Channel 2</strong><br><br>• Reads an Atom/RSS feed and shows its entries on your homepage.<br>• Paste a YouTube Playlist URL in <strong>Settings → Channel 2</strong>.<br>• Use the <strong>‹ / ›</strong> buttons to scroll through entries.<br>• Click any entry to open it in a new tab.",
  h_channel3:
    "<strong>Channel 3</strong><br><br>• Reads an Atom/RSS feed and shows its entries on your homepage.<br>• Paste a YouTube Playlist URL in <strong>Settings → Channel 3</strong>.<br>• Use the <strong>‹ / ›</strong> buttons to scroll through entries.<br>• Click any entry to open it in a new tab.",
  h_channel4:
    "<strong>Channel 4</strong><br><br>• Reads an Atom/RSS feed and shows its entries on your homepage.<br>• Paste a YouTube Playlist URL in <strong>Settings → Channel 4</strong>.<br>• Use the <strong>‹ / ›</strong> buttons to scroll through entries.<br>• Click any entry to open it in a new tab.",

    h_llm:
        "<strong>🧠 Tech Support</strong><br><br>• Type a question and press Send for a step-by-step answer.<br>• Tap a quick-question button to get instant help on a common topic.<br>• Tap the microphone to speak your question instead of typing.<br>• Tap the camera to attach a screenshot of a problem and have it read for you.",

      h_task:
        "<strong>📋 Tasks</strong><br><br>• Create tasks with titles, descriptions, and colour labels.<br>• Add subtasks within each task.<br>• Check off completed tasks to remove them.<br>• Use the ✎ icon to edit a task, ✖ to delete.<br>• Deleted tasks can be undone for 5 seconds.<br>• All data is saved locally in your browser.",

      h_cast:
              "<strong>🎙️ Cast (Podcasts)</strong><br><br>• Upload podcast audio files (250MB limit per file).<br>• Use the lock icon to unlock, then click a track to play.<br>• Use ⏮ ⏭ buttons to navigate between tracks.<br>• The visualiser animates while playing.<br>• Podcasts are stored locally in your browser.",

            h_support:
              "<strong>🤝 Support</strong><br><br>• The Support element contains an image or video upload.<br>• The link can be to your website, shop, donation page, ticket supplier etc.<br>• Configure in <strong>Settings → Support</strong>.<br>• Upload an image or video (stored as data URL).<br>• Add a title, external URL link, and description.<br>• All data is saved locally in your browser.",

            h_flip:
              "<strong>➡️ Flipboard</strong><br><br>• Shows curated stories from a Flipboard profile or topic.<br>• Add a profile (<code>@user</code>) or topic (<code>#topic</code>) URL in <strong>Settings → Flipboard</strong>.<br>• Use <strong>‹ ›</strong> to scroll through stories.<br>• Click any story to open it on the source website.",

            h_lemmy:
              "<strong>🐘 Lemmy</strong><br><br>• Shows posts from a Lemmy community.<br>• Pick a server and enter a community (e.g. <code>privacy</code>) in <strong>Settings → Lemmy</strong>.<br>• Use <strong>‹ ›</strong> to scroll through posts.<br>• Click any post to open it on Lemmy.",

            h_email:
              "<strong>📧 Email</strong><br><br>• Shows your latest unread emails from your inbox.<br>• Add an inbox RSS feed URL in <strong>Settings → Email</strong>.<br>• Use <strong>‹ ›</strong> to move between emails.<br>• Click an email to advance to the next one.",

            h_newsletter:
              "<strong>✉️ Newsletter</strong><br><br>• Shows the latest items from your chosen feed or the Handi newsletter.<br>• Pick a feed in <strong>Settings → Newsletter</strong>.<br>• Use <strong>‹ ›</strong> to scroll through items.<br>• Click any heading to read the full item.",

            h_sports:
              "<strong>⚽ Sports</strong><br><br>• Shows today's live football fixtures and odds.<br>• Choose which leagues to follow in <strong>Settings → Sports</strong>.<br>• Tap an odds box to open the bookmaker's site.",

    h_modalTitle: "Module Help",
  h_gotIt: "Got it",
  h_noHelp: "No specific help available.",
  h_helpButton: "Help",
  h_helpAria: "Help for this module",
  h_pinToTop: "Pin to top",
  h_unpin: "Unpin",

  // Dashboard rotating messages
  d_msg_1: '💰 Do you have money issues? Contact the government agency <a href="https://mabs.ie/">MABS</a>.',
  d_msg_2: '👬 We all could do with a friend sometime; talk to <a href="https://www.alone.ie/">ALONE</a>.',
  d_msg_3: "🔒 Surf the Web securely with <a href='https://proton.me'> Proton</a>",
  d_msg_4: '🆘 Add your emergency info to your phone: Click Settings -> search: "Emergency"',
  d_msg_5: "🚑 Need help quick? Set your <a href='https://support.google.com/android/answer/9319337?hl=en-GB'>Android</a> or <a href='https://support.apple.com/en-gb/guide/personal-safety/ips4f0cd709b/web'>Apple</a> device to alert emergency services.",
  d_msg_6: "📻 Mute the audio on this homepage by clicking the speaker icon in the footer.",
  d_msg_close: "Dismiss message",

  // PWA install banner
  d_installTitle: "Install HandiHomepage on your device",
  // d_installTitlePack: when an admin-signed pack loads, the install banner
  // names the pack. The {NAME} placeholder is substituted with the pack name
  // at runtime; translators should keep it.
  d_installTitlePack: "Install {NAME} on your device",
  d_install: "Install",
  d_close: "Close",
  d_installDismiss: "Dismiss install banner",
  d_install_ios_1: "Tap the <strong>Share</strong> button (the square with an up arrow).",
  d_install_ios_2: "Scroll down and tap <strong>Add to Home&nbsp;Screen</strong>.",
  d_install_ios_3: "Confirm the name, then tap <strong>Add</strong> in the top right.",
  d_install_android_firefox_1: "Tap the <strong>three-dot</strong> menu (top right).",
  d_install_android_firefox_2: "Tap <strong>Install</strong> or <strong>Add to Home&nbsp;Screen</strong>.",
  d_install_android_firefox_3: "Confirm — the icon appears in your app drawer, just like any other app.",
  d_install_android_1: "Tap the <strong>three-dot</strong> menu (top right).",
  d_install_android_2: "Tap <strong>Install app</strong> (or <strong>Add to Home&nbsp;Screen</strong> on older Chrome).",
  d_install_android_3: "Confirm — the icon appears in your app drawer and home screen.",
  d_install_firefox_1: "Firefox doesn't install websites as a standalone app.",
  d_install_firefox_2: "Set it as your homepage instead: menu <strong>☰</strong> &rarr; Settings &rarr; Home &rarr; Homepage &amp; new windows &rarr; Custom URLs, then enter this address.",
  d_install_chromium_1: "Look for the <strong>install icon</strong> (a small monitor with a downward arrow) in the address bar.",
  d_install_chromium_2: "Click it and choose <strong>Install</strong> in the popup.",
  d_install_chromium_3: "The app then opens in its own window &mdash; like a standalone application.",

  // Footer
  d_customizeDashboard: "Customize Dashboard",
  d_buildOwnPack: "Buy your Handi-tablet",
  d_freeTrial: "✨ Try Premium",

  // Search placeholder
  d_searchPlaceholder: "Private search query here...",
};
