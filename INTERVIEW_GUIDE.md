# HeritageHub India — Interview Preparation Notes

## 30-second project introduction

“HeritageHub India is a responsive cultural heritage discovery platform that organizes information and original photographs from four state-wise source PDFs. Users can explore 28 states and six cultural categories through an interactive India map, search and filters, image galleries and favorites. I extended the experience with a dataset-powered heritage guide, itinerary suggestions, state comparison, quizzes, browser voice narration and local analytics. The main goal is to make India's diverse cultural information easier to discover through an engaging digital experience.”

## Problem statement

Cultural information is often spread across separate documents and is difficult to browse by location or theme. This project brings the supplied material into one searchable, visual interface while retaining source PDF and page references.

## Main modules

- Home and animated destination slideshow
- India map and state selector
- State/category/search-based heritage explorer
- Original photo gallery and favorites
- Dataset-powered heritage guide
- Collection-based travel itinerary generator
- Cultural state comparison
- Source-record quiz
- Browser text-to-speech guide
- Festival explorer based only on source text
- Local analytics and local review demo

## Technology discussion

- **HTML5:** page structure and semantic content areas.
- **CSS3:** responsive layout, cards, transitions, slideshow and mobile styles.
- **JavaScript:** JSON loading, search/filter logic, dynamic cards, quiz, itinerary, comparison and modal/gallery behavior.
- **JSON:** structured records for state, category, title, details, image paths, source PDF and page.
- **Leaflet + GeoJSON:** interactive map experience.
- **localStorage:** favorites, local reviews and local activity counters.
- **Web Speech API:** browser-based narration.

## Example interview questions and answer cues

**Why did you build this project?**  
To make the supplied cultural heritage information easier to search and explore by state, category and photograph.

**How does search work?**  
The browser loads the JSON records and filters them by selected state, category and text query. The matching records are rendered as cards.

**How are favorites saved?**  
The favorite record keys are stored in browser localStorage, so they remain after refreshing the same browser on the same device.

**How does the map work?**  
Leaflet renders the map and GeoJSON supplies state boundary features. Selecting a state filters the heritage collection.

**Is the assistant a real LLM?**  
Not in this edition. It is a dataset retrieval prototype that matches user terms against the bundled records and returns source-backed entries. A production generative assistant would need a secure server-side AI API integration.

**What would you improve next?**  
Review the page-level extraction against the PDFs, normalize records into item-level data, connect a production database/API, add authentication and shared reviews, and integrate a secure AI service and route-aware travel APIs.

## Demo flow

1. Show the animated homepage and explain that it uses the project's local heritage photos.
2. Select a state on the map, then filter by a cultural category.
3. Open a card, show the complete description, source page and image gallery.
4. Save it as a favorite and show the Favorites section.
5. Ask the Heritage Guide a query such as “Tell me about Kharchi Puja”.
6. Generate a short itinerary and compare two states.
7. Run the quiz and demonstrate voice narration.
8. Show the analytics dashboard and explain that it is local demo data.

Be transparent about the difference between a working prototype and production services. Do not claim live AI, shared user reviews, live bookings or 360° VR unless those integrations are actually implemented.
