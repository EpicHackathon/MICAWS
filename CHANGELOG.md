# MICAWS changes

## Unpushed

- Live English meetings with Ollama now show editable transcript topics before the model responds. Short background requests refine the map and keep new speech visible while earlier updates finish.

- Fixed temporary scrollbars that cut short the return from Team Roles, kept branch zoom timing consistent through quick clicks and smoothed Bubble preview expansion and dismissal.

- Fixed stretched topic text during branch zooms in both directions and kept fading connectors behind returning cards.

- Added a Windows launcher that starts missing local services and opens MICAWS in developer mode.

- Reduced recording memory use, added queue and processing timers, improved Ollama map recovery and replaced local summary generation with grounded excerpts. Branches now crossfade when you zoom in, return to a wider view, or switch between Show all and Big picture.

- Integrated map controls into the live header. Hover previews stay open until you hover another branch, click the background or press Escape. Zooming and panning no longer reveal children.
- Fixed fullscreen deletion and require a fresh confirmation if the selected branch changes while the dialog is open.

- Added four optional Codex project roles for feature investigation, UI and accessibility review, regression coverage and independent change review.

- Improved focused root text contrast, added immediate hover previews at normal zoom and added a customizable Backspace shortcut with deletion confirmation.

- Added live AI & Processing settings with browser preferences, installed Ollama models, a synthetic speed test and confirmation before switching to cloud processing.

- Added an optional lightweight Ollama mode for live English maps, with a local speech and mapping benchmark.

- Hover to explore smaller children, hold to move one topic, or double-click to edit. Each gap has one insertion bar. Undo and Redo cover map changes and manual action items from the toolbar or keyboard. Help now carries the editing instructions.

- Live and saved maps ease into branches on click. Zooming and panning no longer reveal or hide children. Double-click a topic with editing access to edit it directly. Dragging that topic keeps Edit mode on. Panels scale the view proportionally and preserve your place. The canvas stays free of outlines while buttons and topics retain focus indicators.

## 2026-12-20 · main

- Live map connectors pulse with microphone activity in Tree, Linear and Bubble. Pulses fade toward each topic. Turn them off under **Accessibility & language**. Developers can preview them with an audible sample in **Extras**.

- The live map fills the workspace. Rename the meeting, open tools on demand, and use **D** for Map only. Recording now shows elapsed time and microphone activity. Topic editors adapt to the space beside the map.

- Explore a sample meeting on the welcome page and take a guided tour of the live workspace. The map and recording controls are closer to the top. Find themes, reset and sample batches under Extras, and reading controls, languages and the optional keyboard outline under Accessibility & language.
- Hold a dragged topic over a collapsed branch in Big picture for two seconds to open it and choose a destination. Escape cancels the move.
- In Edit mode, click a branch in Big picture to explore it or double-click to edit. Show all keeps the full map visible. Disabled shortcuts now show their previous key crossed out.
- Customize map, editing and recording shortcuts in **Keyboard shortcuts** under **Accessibility & language** for live meetings or **Accessibility & reading** for saved meetings. On US keyboards, Shift + / opens the menu. Use = or + to zoom in and − to zoom out.
- Disable a shortcut without losing its key. Enable it again or choose another key if the old one is taken. Hover or focus a button for a description.
- Topic editors warn when newer wording is available. Saved meetings keep pending changes separate, uploads check for stale data, and map processing limits automatic retries.
- GitHub Actions generates a technical summary for each push.
