// The English edition of the fictional library. Same story and structure as zh.mjs, written anew in
// English, because writing habits cannot be translated sentence by sentence.
export default {
  user: 'Jiangnan Xu',
  ui: {
    description: 'Online demo of Writing Lab. Learn a writing style from your own articles and use it to draft and revise.',
    broken: 'The demo could not be loaded. Please refresh the page. It needs a recent version of Chrome, Edge, Firefox or Safari.',
    badge: 'Demo',
    about: [
      'The author, articles and drafts are fictional. The interface and the logic are those of the full version, and everything runs in your browser.',
      'The model is simulated with prepared replies. It uses no network and costs nothing. To use a real model, enter your own DeepSeek key under “Model settings” on the Writing Desk.',
      'Your changes are kept in this browser only.',
    ],
    reset: 'Restore sample data',
    licenses: 'Open-source licences',
    resetConfirm: 'This discards every change you made in the demo and restores the sample data. Continue?',
    simulated: 'The demo answers with a simulated model. This request stays in your browser, costs nothing, and returns a draft written in advance.',
    fill: 'Fill in a sample reply',
    tour: {
      open: 'Guided tour', start: 'Start', skip: 'Look around', next: 'Next', previous: 'Back', done: 'Done', progress: '{{current}} / {{total}}',
      stopped: 'The tour has stopped. You can start it again from “Demo” at the top.',
      steps: {
        welcome: ['Welcome to Jiangnan Xu’s library', 'Jiangnan is a fictional author with 17 articles. Each of the four pages at the top has one job: “Writing Desk” for drafting, “My Articles” for originals, “Writing Styles” for habits, and “Personal Materials” for facts. We will visit them in turn, in about four minutes.'],
        deskTab: ['To write or revise, click here', 'You will spend most of your time at the Writing Desk. The other three pages prepare what it needs, so you switch to them only when necessary. Click “Writing Desk” now.'],
        draft: ['An unfinished draft', 'The first paragraphs of “After the rain” sound like Jiangnan. The last one is full of stock phrases. We will ask the model for a new version in the author’s style and keep only the useful changes.'],
        sourcesTab: ['First, see what the model will read', 'Material is chosen before drafting. Click here to open the sources.'],
        advice: ['Advice drawn from the author’s own articles', 'Jiangnan confirmed every line, and each one links to the original text. Clear a box to leave it out.'],
        preview: ['Check before sending', 'Click here to see the full request. Nothing has been sent to a model so far.'],
        request: ['Nothing in the request is hidden', 'Every source and the exact text are listed here. The model never sees an article that is not on this list.'],
        send: ['Permission is given once per request', 'The box above has been ticked for you. In the demo a simulated model answers, without any network access.'],
        patch: ['Decide change by change', 'Red text would be removed, green text added. You accept or decline each change. This one drops the clichéd ending.'],
        merge: ['Merge what you selected', 'Only the changes you accepted are written into the draft.'],
        merged: ['Every change can be traced and undone', 'The merge log can undo what you just did. Your own edits to the model’s text are collected too, and with enough of them the app can suggest new rules.'],
        libraryTab: ['For a new article or an old one, click here', 'Habits and facts both come from your originals. Switch from the Writing Desk to “My Articles” when you have finished something new, want to find or revise an old piece, or need to sort your articles.'],
        add: ['Start by adding your own writing', 'Paste the text or import a file. Several articles in the same style make the statistics more reliable.'],
        article: ['Choose a genre and add it to a style', 'An article counts towards a style only after you add it there. You can change both at any time.'],
        versions: ['Every version is kept', 'These are two versions of a past draft. Editing never overwrites the old one, so you can always compare or restore.'],
        profilesTab: ['After adding articles, or when a draft sounds wrong, click here', 'Once new articles have joined a style, open “Writing Styles” to see what changed. Come here too when a draft does not sound like you, and check which habits it used.'],
        profile: ['A style is more than a description', 'Sentence length, pauses, words and punctuation are counted by the program. Click a number to see the count and the sentences for each article.'],
        rules: ['You confirm what the model suggests', 'Each rule lists the sentences for and against it, and the program checks every quotation word for word. Once confirmed, a rule can be used the next time you draft at the Writing Desk.'],
        distill: ['For more rules, distill them here', 'Choose articles, give the prepared document to an AI tool, and paste its reply back to be checked. You can also ask the model directly with “Extract rules” at the Writing Desk.'],
        materialsTab: ['When a draft needs real facts, click here', 'Before you write about a date, a figure or an experience, open “Personal Materials” to see whether it has been verified. Come here as well after using “Extract materials” at the Writing Desk, to check each result.'],
        materials: ['Only verified facts can go into a draft', 'Facts taken from an article link back to the sentence. If one is right, click “Mark as verified”. For an experience without a source, add a statement of your own. Then return to the Writing Desk, where you can select it for a draft.'],
        end: ['Which page, and when', '<ul><li><b>Writing Desk</b>: write or revise a draft</li><li><b>My Articles</b>: add, find or edit originals</li><li><b>Writing Styles</b>: confirm rules, or fix a draft that does not sound like you</li><li><b>Personal Materials</b>: verify facts for a draft</li></ul>Now try anything. Here you can replay the tour or restore the sample data, and next to it you can switch languages.'],
      },
    },
  },
  model: {
    name: 'Simulated model',
    id: 'preset-replies',
    before: 'text_before_cursor',
    lost: 'The key was only kept in the page you had open before. Please enter it again in Model settings.',
    noDraft:
      'The demo has no prepared draft for this topic. Pick one of the sample drafts at the top left, use “Import draft” for your own text, or connect your own DeepSeek key in Model settings.',
    noRules: 'The demo has no prepared findings for these sentences. Select a few more of the sample articles, or connect your own key in Model settings.',
    noPolish: 'The demo has no prepared suggestion for this passage. Try selecting a whole paragraph of the sample draft, or connect your own key in Model settings.',
    noCheck: 'The local check runs a classifier in the full version. The demo leaves it out and never shows made-up scores.',
  },
  articles: [
    {
      key: 'bus', title: 'The Last Bus', genre: 'genre-essay', tags: 'city,night', date: '2026-09-14', styles: ['quiet'],
      body: `The number on the bus sign jumped from three to fifteen.

The man beside me put his gloves back on. I put my phone in my pocket. Across the road a clerk was carrying in the two chairs from outside the corner shop.

He took the first one and stopped to look at the sky. The wind blew a flyer to the edge of the shelter, then took it away again. Someone asked if there was another bus, and nobody answered.

When the number reached twelve, the clerk came out for the second chair. He nodded at us. I nodded back.

The chairs were in. The bus was not.`,
      was: [['He took the first one and stopped to look at the sky.', 'He took the first one and looked up at the pitch-black sky, as though he were very tired.'], ['Someone asked if there was another bus, and nobody answered.', 'Someone asked if there was another bus, but everyone felt so discouraged that nobody answered.']],
    },
    {
      key: 'shoes', title: 'The Shoe Repair Stall', genre: 'genre-essay', tags: 'city,neighbours', date: '2026-09-28', styles: ['quiet'],
      body: `A price list was taped to the wooden box, each letter gone over twice in ballpoint.

Heels were eight dollars, stitching was three. The bottom line said he did not come when it rained.

I had brought an old pair of brown shoes, and the right sole was open. He turned it over and pressed it with his thumb. He said it had two more years in it. I sat on the low stool with one foot in a borrowed slipper.

A boy crouched next to him to watch the thread. The boy asked if the needle ever broke. He let him touch it, and said this one was six years old.

When the shoe was done he would not take my money. He said the thread was a leftover. It rained the next day. The box was gone.`,
    },
    {
      key: 'quilt', title: 'Airing the Quilt', genre: 'genre-essay', tags: 'family', date: '2026-10-11', styles: ['quiet'],
      body: `My mother called to say there was sun today.

I carried the quilt up to the roof. Three others were already on the line, all in faded patterns. I found a stretch near the end and used two pegs.

A radio was playing downstairs, too low to make out the song. A cat came from behind the water tank and lay down in the shadow of the quilt. I stood next to it and did not know whether to chase it off.

By four o'clock the shadow had moved to the wall. The cat had moved with it. When I took the quilt down it lifted its head and looked at me.

My mother called again that evening and asked if I had done it. I said I had. There was cat hair on it.`,
    },
    {
      key: 'nov7', title: '7 November', genre: 'genre-diary', tags: 'diary', date: '2026-11-07', styles: ['quiet'],
      body: `7 November, clear.

Up at seven, and the kettle was broken. I boiled water in the small pan and stood by the stove. When the first bubble came up, the neighbour started on the piano. It was the same piece, and it stopped at the fourth bar again.

At noon I took a book back to the library. It was two days late and the fine was forty cents. The librarian had no change and told me to pay next time.

In the evening I opened the kettle and found a loose wire. I tightened it and it worked.

Before bed I heard the piano go past the fourth bar. I put down my book and listened to the end.`,
    },
    {
      key: 'umbrella', title: 'The Borrowed Umbrella', genre: 'genre-essay', tags: 'campus', date: '2026-10-25', styles: ['quiet'],
      body: `White tape was wrapped around the handle, with one name on it, Jo.

It rained last Wednesday, and I stood in the doorway of the lecture hall for ten minutes. A girl gave me the umbrella and ran out with her bag over her head. I had no time to ask where to return it.

I asked in three classrooms. In the last one somebody said that Jo had left two years ago, and that the umbrella had been going round ever since.

It rained again on Friday. A new student was standing in the doorway, looking at her watch. I held it out to her.

She asked me my name. I pointed at the tape.`,
      was: [['She asked me my name. I pointed at the tape.', 'She asked me my name. I thought about it, felt a warm glow inside, and pointed at the tape, hoping the umbrella would be passed on forever.']],
    },
    {
      key: 'sixth', title: 'Moving to the Sixth Floor', genre: 'genre-diary', tags: 'diary,moving', date: '2026-11-22', styles: ['quiet'],
      body: `22 November, cloudy.

There were eleven boxes and no lift. At the fifth box I sat down for a while on the window sill of the fourth floor. Half a pot of chives was growing there.

An old man opened his door to cut some, saw me, and went back in for a glass of water. He said he had the best legs in the building.

At night I could not find the scissors or the bottle opener. I cut the tape with my key and made the bed first.

With the light off, there was a small patch of street light on the ceiling. It was a little brighter than the old room.`,
    },
    {
      key: 'notes', title: 'Do Notes Need to Look Good?', genre: 'genre-opinion', tags: 'study', date: '2026-09-20', styles: ['plainly'],
      body: `Does it help at all if your notes look good?

I once saw a notebook in four colours. The headings were blue, the key points were red, and every example had a frame. Its owner never opened it before the exam, because she did not want to crease the pages.

Looking good is not the problem. The trouble is that layout time comes out of thinking time. If a page takes two hours and ninety minutes of that go into choosing colours, the ideas get half an hour.

Someone will say that tidy notes are faster to review. That is half right. Tidiness helps you find the place, but it does not help you understand it. What saves time is the one sentence you wrote in your own words, however ugly the handwriting.

So I write the ugly version first. If I can still read it the next day, I decide whether to copy it out. Mostly I do not.`,
      was: [['That is half right.', 'First of all, this view has some merit, but we should also look at it critically.']],
    },
    {
      key: 'unfinished', title: 'Should You Put Down a Book You Cannot Finish?', genre: 'genre-opinion', tags: 'reading', date: '2026-10-05', styles: ['plainly'],
      body: `If you are stuck halfway through a book, should you push on to the end?

I used to think so. I spent five months on a history of navigation, two pages a day. On the last day all I remembered was that I had finished it.

Persistence is worth something, provided you know what you are persisting for. Putting up with boredom to understand a question is not the same as putting up with it to tick a box.

People who disagree worry that giving up becomes a habit. That worry is fair. So I made a rule. Before I put a book down I write three sentences: what it is about, where I got stuck, and what would make me open it again.

If I cannot write them, I read ten more pages. If I can, the book has already given me something.`,
    },
    {
      key: 'apps', title: 'Can an App Plan Your Day?', genre: 'genre-opinion', tags: 'tools,time', date: '2026-10-19', styles: ['plainly'],
      body: `Will a better to-do app leave you with less to do?

I changed apps four times last year. Each time I moved the old list across, and moving it felt like progress. Then I counted, and there were still twenty-three things on it.

Software is good at reminding and bad at choosing. It can tell me to write a report at three o'clock, but it will never ask if the report still needs writing. Choosing means letting someone down, or admitting that you cannot do it all. Neither is on the feature list.

Perhaps I was using them wrong. That is possible. But if a tool takes two weeks to learn, those two weeks are part of its price.

Now I use one sheet of paper and write three lines a day. Before I add a fourth, I have to cross one out.`,
    },
    {
      key: 'slow', title: 'Reading “Notes of a Slow Reader”', genre: 'genre-reading', tags: 'reading,review', date: '2026-11-02', styles: ['plainly'],
      body: `Is reading slowly a fault?

The author of this little book does not think so. In ninety pages he tells how he spent a year on one collection of stories. In chapter three he copies the same paragraph four times, and each time he finds a comma he had missed.

I do not agree with all of it. He makes slowness sound like a virtue, as if fast readers were not trying. At work, reading slowly only keeps other people waiting.

But one point won me over. He says you do not reread to remember, you reread to see what your earlier self missed. I took out my notes from last year, and one of the quotations was copied wrong.

It is a good book for the train. It should not be finished in one go, and I suspect it would agree.`,
    },
    {
      key: 'meeting', title: 'Does Every Meeting Need a Decision?', genre: 'genre-opinion', tags: 'teamwork', date: '2026-11-18', styles: ['plainly'],
      body: `Is a meeting wasted if nothing is decided?

Last month our club met for two hours to discuss a new venue. We went home without a decision. Someone wrote in the group chat that another evening was gone.

I see it differently. That was the night we learned that the people against the move were not being difficult. Two of our members use wheelchairs, and the new place has no ramp. That was worth more than a decision.

Of course we cannot meet like that every time. No decision is fine, but no record is not. Write down what we learned, what we still need to know, and who will find out. Then the next meeting does not start from zero.

In the end it took us fifteen minutes. We kept the venue and changed the time.`,
    },
    {
      key: 'corner', title: 'Reading Corner: Term Report', genre: 'genre-project', tags: 'reading corner,report', date: '2026-07-10', styles: ['brief'],
      body: `The reading corner lent 214 books this term, 61 more than last term.

It opened on Tuesday and Thursday afternoons, 32 times in total. Nine volunteers took turns, two per shift. After the sign-out sheet moved to a shared table, missing entries fell from 17 to 3.

There were two main problems. Popular titles had only one copy, and the average wait was 12 days. Nobody was free in exam week, and the corner closed twice.

The plan for next term is to buy 15 extra copies for $600. In exam week readers will check books out themselves, and the front desk will take returns.`,
      was: [['There were two main problems.', 'Although some success was achieved, there is still room for improvement.'], ['missing entries fell from 17 to 3', 'missing entries fell noticeably']],
    },
    {
      key: 'printer', title: 'When the Printer Will Not Connect', genre: 'genre-tech', tags: 'devices,troubleshooting', date: '2026-08-21', styles: ['brief'],
      body: `Check the network name on the printer screen first. Eight times out of ten the fault is there.

1. The name differs from the computer: choose the network again in the printer settings and enter the password.
2. The name matches but it still fails: restart the router and wait two minutes.
3. It connects but nothing prints: open the queue and delete the first job.

With firmware older than 2.4, step 2 may not work. The update takes 8 minutes and must not be interrupted.

Do not keep clicking Print. Every click adds a copy to the queue, and all of them come out later.`,
    },
    {
      key: 'plants', title: 'Plant Corner: Summer Watering Review', genre: 'genre-project', tags: 'plant corner,report', date: '2026-09-05', styles: ['brief'],
      body: `Over the 52 days of summer, 22 of the 26 plants survived.

Six people shared the watering, a little over a week each. All 4 plants that died stood in the west window, with more than 5 hours of direct sun. The cause was not missed watering but strong sun right after it.

The rota ran for 48 days and was missed on 4, each time with a stand-in. Handover used one sheet of paper behind the door, and nothing was watered twice.

Before the next holiday, the plants in the west window move to the corridor. The rota stays on paper, not in an app.`,
    },
    {
      key: 'sheet', title: 'Changes to the Shared Table', genre: 'genre-tech', tags: 'table,guide', date: '2026-10-08', styles: ['brief'],
      body: `The new table starts on 12 October, and the old one becomes read-only that day.

Three things change. Dates use one format, month-day, and anything else turns red. Names come from a list and are no longer typed. Comments are limited to 50 words.

All 380 existing records were moved, and a check of 40 found no errors. Six records without a clear date are on the last page, waiting for the person who entered them.

If a cell turns red, check the date first. If that does not help, leave a comment. Do not add a column.`,
    },
    {
      key: 'audio', title: 'Turning Recordings into Text', genre: 'genre-tech', tags: 'interviews,workflow', date: '2026-11-26', styles: ['brief'],
      body: `One hour of audio takes about two hours to turn into usable text.

1. Transcribe: let the software make a first version, about 10 minutes.
2. Correct: listen and edit, names and numbers above all, about 80 minutes.
3. Divide: one section per question, with the time at the top, about 20 minutes.
4. Check: listen to three random spots for a minute each.

Playing at 0.8 speed is faster than replaying at full speed. Where a word is unclear, write the time. Do not guess.

Keep text and audio in the same folder. File names carry the date and a number, never the name of the person.`,
    },
    {
      key: 'sill', title: 'On the Window Sill', genre: '', tags: '', date: '2026-12-06', styles: [],
      body: `6 December, grey.

This morning there was a new shoot on the mint. I cut it back too hard last week and thought it was finished.

After homework in the afternoon I moved it to a bigger cup. I feel a lot better. Remember to buy soil tomorrow.`,
    },
  ],
  styles: [
    { key: 'quiet', name: 'Quiet narrative', note: 'Essays and diary. Few feelings named, many small actions.' },
    { key: 'plainly', name: 'Plain argument', note: 'Opinion and reading notes that start from a question.' },
    { key: 'brief', name: 'Working notes', note: 'Reports, guides and notices, result first.' },
    { key: 'old', name: 'Early exercises', note: 'Two years old and no longer used.', archived: true },
  ],
  rules: [
    { style: 'quiet', topic: 'Ending', habit: 'closeShort:high', statement: 'Ends on a short sentence', advice: 'Keep the last sentence short, 12 words at most',
      support: ['The bus was not.', 'The box was gone.', 'There was cat hair on it.', 'I pointed at the tape.'] },
    { style: 'quiet', topic: 'First image', statement: 'Begins on one small visible object and gives no background', advice: 'Start from a concrete thing or a number, and let time and reasons follow later',
      support: ['The number on the bus sign jumped from three to fifteen.', 'A price list was taped to the wooden box, each letter gone over twice in ballpoint.', 'White tape was wrapped around the handle, with one name on it, Jo.'], counter: ['My mother called to say there was sun today.'] },
    { style: 'quiet', topic: 'Emotion', statement: 'Moods stay hidden in gestures and are hardly ever named', advice: 'Delete words that explain a feeling and show one visible action instead',
      support: ['The man beside me put his gloves back on.', 'I nodded back.', 'He turned it over and pressed it with his thumb.', 'I put down my book and listened to the end.'] },
    { style: 'quiet', topic: 'Dialogue', statement: 'Speech is reported indirectly, quotation marks are missing', advice: 'Turn dialogue into one reported line and keep only the half that matters',
      support: ['He said it had two more years in it.', 'The boy asked if the needle ever broke.', 'He said he had the best legs in the building.', 'I said I had.'] },
    { style: 'quiet', topic: 'Full circle', statement: 'Things from the first paragraph return near the end', advice: 'Come back to the object you started with and say what became of it',
      support: ['The chairs were in.', 'Before bed I heard the piano go past the fourth bar.', 'She asked me my name.'] },
    { style: 'plainly', topic: 'Opening', habit: 'openQuestion:high', statement: 'The first sentence is a question', advice: 'Open with a question',
      support: ['Does it help at all if your notes look good?', 'If you are stuck halfway through a book, should you push on to the end?', 'Will a better to-do app leave you with less to do?', 'Is reading slowly a fault?', 'Is a meeting wasted if nothing is decided?'] },
    { style: 'plainly', topic: 'Example', statement: 'A personal experience with an exact figure follows right after', advice: 'Give one example of your own in the second paragraph, with at least one precise number',
      support: ['I once saw a notebook in four colours.', 'I spent five months on a history of navigation, two pages a day.', 'I changed apps four times last year.', 'Last month our club met for two hours to discuss a new venue.'] },
    { style: 'plainly', topic: 'Other opinions', statement: 'Grants what critics get right before explaining where they part', advice: 'State one objection, accept its reasonable part, then reply',
      support: ['That is half right.', 'That worry is fair.', 'But one point won me over.'], counter: ['I do not agree with all of it.'] },
    { style: 'plainly', topic: 'Final step', statement: 'The last paragraph offers something tiny that works today', advice: 'Finish with what you do now. Do not appeal to readers or summarise',
      support: ['So I write the ugly version first.', 'If I cannot write them, I read ten more pages.', 'Now I use one sheet of paper and write three lines a day.', 'In the end it took us fifteen minutes.'] },
    { style: 'brief', topic: 'Result', statement: 'The main outcome or key judgement comes immediately', advice: 'Put the conclusion and the most important figure in sentence one, background later',
      support: ['The reading corner lent 214 books this term, 61 more than last term.', 'Check the network name on the printer screen first.', 'Over the 52 days of summer, 22 of the 26 plants survived.', 'One hour of audio takes about two hours to turn into usable text.'] },
    { style: 'brief', topic: 'Person', habit: 'self:low', statement: 'Rarely uses the first person', advice: 'Rarely use the first person',
      support: ['Nine volunteers took turns, two per shift.', 'Six people shared the watering, a little over a week each.'] },
    { style: 'brief', topic: 'Problems', statement: 'Faults come with counts and causes, without cushioning', advice: 'For every problem say how often it happened and why. Drop phrases such as “room for improvement”',
      support: ['Popular titles had only one copy, and the average wait was 12 days.', 'The cause was not missed watering but strong sun right after it.', 'Six records without a clear date are on the last page, waiting for the person who entered them.'] },
    { style: 'brief', topic: 'Warning', statement: 'Closes by telling readers what must not be done', advice: 'Leave one clear prohibition for last, with its consequence or an alternative',
      support: ['Do not keep clicking Print.', 'Do not add a column.', 'The rota stays on paper, not in an app.', 'Do not guess.'] },
  ],
  facts: [
    { quote: 'The reading corner lent 214 books this term, 61 more than last term.', statement: 'The reading corner lent 214 books in spring term 2026, 61 more than the term before', owner: 'Reading corner' },
    { quote: 'After the sign-out sheet moved to a shared table, missing entries fell from 17 to 3.', statement: 'With a shared sign-out table, missing entries fell from 17 to 3', owner: 'Reading corner' },
    { quote: 'Popular titles had only one copy, and the average wait was 12 days.', statement: 'Popular titles have one copy each and an average wait of 12 days', owner: 'Reading corner' },
    { quote: 'The plan for next term is to buy 15 extra copies for $600.', statement: 'Planned for next term: 15 extra copies, budget $600', owner: 'Reading corner' },
    { quote: 'Over the 52 days of summer, 22 of the 26 plants survived.', statement: '22 of 26 plants survived the 52 days of summer', owner: 'Plant corner' },
    { quote: 'All 4 plants that died stood in the west window, with more than 5 hours of direct sun.', statement: 'The 4 plants that died stood in the west window with over 5 hours of direct sun', owner: 'Plant corner' },
    { quote: 'All 380 existing records were moved, and a check of 40 found no errors.', statement: '380 records were moved to the new table. 40 were checked, no errors found', owner: 'Shared table' },
    { quote: 'One hour of audio takes about two hours to turn into usable text.', statement: 'Turning one hour of audio into text takes about two hours', owner: 'Me' },
    { quote: 'I changed apps four times last year.', statement: 'Changed to-do apps four times last year', owner: 'Me' },
    { quote: 'Last month our club met for two hours to discuss a new venue.', statement: 'The club met for two hours in October 2026 to discuss a new venue', owner: 'Club' },
    { quote: 'I spent five months on a history of navigation, two pages a day.', statement: 'Read a history of navigation in five months, two pages a day', owner: 'Me' },
    { quote: 'It was two days late and the fine was forty cents.', statement: 'Paid a fine of forty cents for a library book two days late, 7 November 2026', owner: 'Me' },
  ],
  self: { title: 'How I write', statement: 'Usually finishes a first draft, waits a day, and only then edits', owner: 'Me', kind: 'Opinion' },
  verified: [0, 3, 4],
  conflict: 2,
  preferences: [
    { scope: 'global', topic: 'Punctuation', advice: 'No exclamation marks. Quotation marks only for real quotations', reason: 'My habit, for everything I write' },
    { scope: 'genre', genre: 'genre-project', topic: 'Figures', advice: 'Write quantities as numerals, always with a unit', reason: 'Reports get copied into tables' },
    { scope: 'style', style: 'quiet', topic: 'Similes', advice: 'One simile per piece at most, better none', reason: 'My old drafts have too many and are tiring to read' },
    { scope: 'style', style: 'quiet', topic: 'Similes', advice: 'Avoid similes and write down what is there', reason: 'Tried it in a few pieces and they became clearer' },
  ],
  manual: { style: 'quiet', topic: 'Exact amounts', statement: 'Times and prices are given as precise amounts', advice: 'Give precise numbers for time, money and quantity, not “some” or “a long while”',
    evidence: [['shoes', 'Heels were eight dollars, stitching was three.'], ['nov7', 'It was two days late and the fine was forty cents.'], ['umbrella', 'It rained last Wednesday, and I stood in the doorway of the lecture hall for ten minutes.']], reason: 'Exact figures, no rough ones' },
  tasks: [
    {
      key: 'letter', topic: 'A letter to new students', genre: 'genre-letter', style: '', length: 120, audience: 'First-year students', purpose: 'Welcome booklet', date: '2026-12-08',
      outline: '1. Welcome, and why I am writing\n2. Practical tips on the canteen, library and study hall\n3. Who to ask for help', facts: 'The library closes at ten in the evening.', constraints: 'No lecturing.',
      plain: `Dear new student,

First of all, welcome to this vibrant and inspiring community! Starting university is an important chapter in your life's journey, and therefore I would like to share a few helpful suggestions with you.

When it comes to daily life, the canteen offers a rich variety of dishes, so you can choose according to your own taste. The library closes at ten in the evening, so please plan your study time wisely. At the same time, the study hall is a valuable place for personal growth, but it is also important to maintain a healthy balance between work and rest.

Finally, if you encounter any difficulties, please do not hesitate to reach out, because teachers and fellow students are always more than happy to support you. In conclusion, I hope you will treasure this precious time, chase your dreams with courage, and write your own amazing story!

Best wishes for your studies and your life!`,
      styled: `Hello,

The tables by the window on the second floor of the canteen are gone by eleven forty. That is what I learned in my first week.

The library closes at ten in the evening. At ten to ten they play some music. If you start packing then, there is time. You do not have to go to the study hall every day. When you do, take a jumper.

If something is wrong, knock at the porter's room. If the light is on, someone is there.

The rest you will find out.

Someone two years ahead of you`,
      cont: 'One more small thing. The shoe repair stall by the gate does not come when it rains, so take your shoes on a dry day.',
      state: 'plain',
    },
    {
      key: 'minutes', topic: 'Why nobody reads the minutes', genre: 'genre-opinion', style: 'plainly', length: 180, audience: 'Club members', purpose: 'Club newsletter', date: '2026-12-10',
      outline: '1. Start from a question\n2. Last month as an example\n3. Reply to “the fuller the better”\n4. What I do now', facts: 'Last month the minutes ran to four pages. Of 31 people in the group, 5 opened them.', constraints: 'Do not blame whoever wrote them.',
      plain: `In today's fast-paced world of student clubs, meeting minutes play a crucial role. However, in reality, many of these documents go completely unread. So what are the reasons behind this phenomenon?

First, minutes are often far too long. For example, last month the minutes ran to four pages, but of the 31 people in the group only 5 opened them. This clearly shows that excessive length reduces people's willingness to read. Second, the key points are often not highlighted, and therefore readers find it difficult to grasp the essential information quickly.

Some people believe that the more comprehensive the minutes are, the better. Although this view has some merit, comprehensive does not necessarily mean effective. If a clear structure is missing, even the most detailed record will fail to make an impact.

In conclusion, we should streamline our minutes, highlight the key points, and clearly define responsibilities. Only in this way can we unlock the true value of meeting minutes and move our club forward.`,
      styled: `When nobody reads the minutes, were they badly written, or too well?

Last month the minutes ran to four pages. Of 31 people in the group, 5 opened them, and one of those had written them.

They were not bad. Who spoke first, who added what and who disagreed was all there. The trouble is that they carried two hours across unchanged, so the reader had to sit through the meeting again.

Some say that full minutes are fair minutes. There is something in that. When people argue, you need a record to check. But only a few need to check it in a year, and all 31 need to know what to bring on Tuesday.

Now I write two versions. The first has three lines: what was decided, who does it, and by when. The second can be as long as it likes, behind a link.`,
      cont: 'I tried it last week. Three lines, and 19 people replied that they had read them.',
      state: 'plain',
    },
    {
      key: 'next', topic: 'Reading corner: plan for next term', genre: 'genre-project', style: 'brief', length: 110, audience: 'Student council', purpose: 'Funding request', date: '2026-12-12',
      outline: '1. Goal\n2. Books and budget\n3. Shifts\n4. Risks', facts: 'Plan: buy 15 extra copies, budget $600. Self-checkout in exam week.', constraints: 'No slogans.',
      plain: `In order to further enrich campus culture and inspire a lasting love of reading, the reading corner will continue to improve its services next term. Our detailed plan is outlined below.

First, in terms of purchasing, we plan to buy 15 extra copies with a budget of $600. Because popular titles have always been in short supply, this initiative will effectively relieve the pressure of waiting and better meet the needs of our readers.

Second, in terms of staffing, we will further optimise our volunteer rota. At the same time, exam week will move to self-checkout, and therefore closures caused by a lack of staff can be avoided.

Finally, in terms of risk management, although self-checkout may lead to missing entries, we will strengthen our communication and continuously raise awareness among readers. Overall, we firmly believe that with everyone's joint efforts, the reading corner will achieve even greater success!`,
      styled: `Next term needs $600 for 15 extra copies of popular titles.

This term the average wait for them was 12 days. With the extra copies it should drop below a week [to be confirmed]. The list follows the number of reservations and goes up in the first week of term.

Opening hours stay the same, Tuesday and Thursday afternoons. Exam week moves to self-checkout, without shifts.

Self-checkout may leave missing entries. The front desk counts the books once a day before closing. If the count falls short, self-checkout pauses. Nobody is asked to explain.`,
      cont: 'If the money falls short, the 8 most reserved titles come first, about $320 [to be confirmed].',
      edits: [['In order to further enrich campus culture and inspire a lasting love of reading, the reading corner will continue to improve its services next term. Our detailed plan is outlined below.', 'Next term needs $600 for 15 extra copies of popular titles.'], ['First, in terms of purchasing, we plan to buy', 'The plan is to buy'], ['Because popular titles have always been in short supply, this initiative will effectively relieve the pressure of waiting and better meet the needs of our readers.', 'This term the average wait was 12 days.'], ['Second, in terms of staffing, we will further optimise our volunteer rota. At the same time, exam week', 'Exam week'], [" Overall, we firmly believe that with everyone's joint efforts, the reading corner will achieve even greater success!", '']],
      state: 'plain-merged',
    },
    {
      key: 'share', topic: 'Should notes be public?', genre: 'genre-opinion', style: 'plainly', length: 160, audience: 'Fellow students', purpose: 'Personal blog', date: '2026-12-15',
      outline: '1. Ask the question\n2. The one time I published mine\n3. The objection: fear of mistakes\n4. Conclusion: publish half', facts: 'Published one set of course notes and received 7 corrections.', constraints: 'Do not tell others to publish.',
      plain: `With the rapid development of the internet, more and more people are choosing to share their notes publicly. So, should notes really be made public? This is a question well worth exploring.

First, sharing notes helps to spread knowledge. For example, I once published a set of course notes and received 7 corrections. Therefore, publishing not only helps others but also allows us to improve ourselves.

Second, some people worry that publishing will expose their mistakes. Although this concern is understandable, mistakes are an unavoidable part of the learning process. If we refuse to share because we are afraid of being wrong, we will miss many valuable opportunities for growth.

In conclusion, the advantages of sharing notes clearly outweigh the disadvantages. We should therefore embrace sharing with an open mind, keep improving through exchange, and ultimately grow together.`,
      styled: `Should other people see the notes you wrote for yourself?

I published one set of course notes. Within three days I had 7 corrections, and two of them were about the same formula. I had been learning that formula by heart for a term.

So publishing helped, at least it helped me.

Others would rather not, because they are afraid of being wrong in public. That fear is real. Notes are full of half-understood sentences that were only meant for the writer. As soon as someone else is going to read them, you cannot help deleting those. Then the notes look better, and you can no longer find what you did not understand.

Now I publish half. What I understand goes out. What I do not stays in the notebook, with a circle next to it.`,
      cont: 'I open the pages with the most circles first. They are more like notes than the half I publish.',
      edits: [['So publishing helped, at least it helped me.', 'Publishing helped me.'], ['you cannot help deleting those', 'you want to delete those']],
      state: 'styled-merged',
    },
    {
      key: 'market', topic: 'The winter market', genre: 'genre-essay', style: 'quiet', length: 140, audience: 'General readers', purpose: 'School magazine', date: '2026-12-18',
      outline: '1. Start from a lamp\n2. The tofu seller and a regular\n3. Daylight, packing up', facts: 'The market opens at half past five and closes at eight.', constraints: 'No words such as “warm” or “touching”.',
      plain: `The winter market is always filled with a rich and lively atmosphere. Although the weather is bitterly cold, the place radiates warmth and energy.

The market opens at half past five and closes at eight. The first thing that catches the eye is the neat rows of stalls and the soft yellow glow of the lamps. The tofu seller greets every customer with enthusiasm, and his smile is like a ray of winter sunshine that warms the heart.

At the same time, a regular customer walks up. Because he comes every day for one piece of tofu, the seller has long since learned his habits. Although they hardly speak, there is a deep understanding between them, and this silent bond is truly touching.

Finally, the sky grows lighter and the sellers begin to pack up. Watching their busy figures, I cannot help but feel deeply moved. Perhaps this is the simplest and most genuine happiness that everyday life has to offer!`,
      styled: `The lamp above the tofu stall hung from a bamboo pole and swung when the wind blew.

The market opens at half past five. When I got there, the tofu seller was breathing on his hands. The first tray was still steaming. He measured it with the back of his knife and cut it into sixteen.

A man in a felt hat came up and did not say anything. The seller took the piece from the top left corner, wrapped it and held it out. The hat put down two coins and left.

I bought one too. He asked me if I wanted firm or soft.

At eight the lamp went out. The pole was still there.`,
      cont: 'A child ran up and touched the pole. It swung once and did not fall.',
      edits: [['The winter market is always filled with a rich and lively atmosphere. Although the weather is bitterly cold, the place radiates warmth and energy.', 'The lamp above the tofu stall hung from a bamboo pole and swung when the wind blew.'], ['The first thing that catches the eye is the neat rows of stalls and the soft yellow glow of the lamps.', 'The stalls stand in two rows, under yellow lamps.'], [', and his smile is like a ray of winter sunshine that warms the heart.', '.'], ['At the same time, a regular customer walks up. Because he comes every day for one piece of tofu, the seller has long since learned his habits.', 'A regular customer walks up. The seller takes the piece from the top left corner, wraps it and holds it out.'], ['Watching their busy figures, I cannot help but feel deeply moved. Perhaps this is the simplest and most genuine happiness that everyday life has to offer!', 'The lamp is out. The pole is still there.']],
      state: 'plain-merged',
    },
    {
      key: 'rain', topic: 'After the rain', genre: 'genre-essay', style: 'quiet', length: 120, audience: 'General readers', purpose: 'Writing practice', date: '2026-12-20',
      outline: '1. People waiting under the eaves\n2. The rain stops and they leave\n3. Into the classroom, already late', facts: 'Class starts at nine.', constraints: 'Do not name the embarrassment.',
      plain: `After the rain, the campus air felt especially fresh, as if the whole world had been washed clean. Because it had suddenly started to pour in the morning, I took shelter under the eaves together with many other students.

First, everyone seemed rather anxious, because class starts at nine. However, the rain showed no sign of stopping. I watched the minutes slip away on my watch and felt increasingly uneasy.

Finally, the rain stopped. At the same time, the crowd quickly broke up and everyone hurried towards the lecture hall. I folded my umbrella and walked faster, but when I opened the classroom door, the lesson had already begun.

At that moment, all eyes were fixed on me, and I felt deeply embarrassed. However, this experience also taught me a valuable lesson: we should always prepare in advance, because opportunity favours those who are ready.`,
      styled: `Seven people stood under the eaves, and only one umbrella was open.

Its owner took two steps out and came back. The rain was loud on the cloth. Someone looked at a watch. I looked at mine.

Then the sound grew smaller. The person in front put out a hand, turned it over and studied the palm. People began to leave. Nobody ran.

The clock at the lecture hall had just reached nine. I closed the umbrella and shook it twice at the side of the path.

When I opened the classroom door, everyone inside looked up.`,
      cont: 'The teacher stopped for a moment and went on writing. I found a seat in the last row and leaned the umbrella against the wall.\n\nA small patch of floor slowly turned dark under its tip.',
      edits: [['Then the sound grew smaller.', 'The sound grew smaller.']],
      extra: '\n\nIn conclusion, I felt deeply embarrassed, because all eyes were fixed on me. It is worth noting that the sky outside the window had already cleared completely.',
      state: 'styled-merged',
    },
  ],
  polish: [
    ['In conclusion, I felt deeply embarrassed, because all eyes were fixed on me.', 'I looked down and searched for a seat in the last row.'],
    ['It is worth noting that the sky outside the window had already cleared completely.', 'Outside the window it was clear.'],
    ['The tofu seller greets every customer with enthusiasm.', 'The tofu seller breathes on his hands.'],
    ['Although they hardly speak, there is a deep understanding between them, and this silent bond is truly touching.', 'Neither of them says anything.'],
    ['Finally, the sky grows lighter and the sellers begin to pack up.', 'It gets light and the sellers pack up.'],
    ['Finally, in terms of risk management, although self-checkout may lead to missing entries, we will strengthen our communication and continuously raise awareness among readers.', 'Self-checkout may leave missing entries. The books are counted once a day before closing.'],
    ['First of all, welcome to this vibrant and inspiring community!', 'Welcome.'],
    ["Starting university is an important chapter in your life's journey, and therefore I would like to share a few helpful suggestions with you.", 'I came here two years before you, and there are a few small things I can tell you now.'],
    ['At the same time, the study hall is a valuable place for personal growth, but it is also important to maintain a healthy balance between work and rest.', 'You do not have to go to the study hall every day. When you do, take a jumper.'],
    ['In conclusion, I hope you will treasure this precious time, chase your dreams with courage, and write your own amazing story!', 'The rest you will find out.'],
  ],
  trims: [['In conclusion, ', ''], ['To sum up, ', ''], ['It is worth noting that ', ''], ['Needless to say, ', ''], ['At the same time, ', ''], ['First of all, ', ''], ['First, ', ''], ['Second, ', ''], ['Finally, ', ''], ['Overall, ', ''], ['in order to', 'to'], ['a large number of', 'many'], ['utilise', 'use'], ['utilize', 'use'], [' truly', ''], [' very', '']],
  revision: { task: 'letter', edits: [['First of all, welcome to this vibrant and inspiring community!', 'Welcome.'], ['In conclusion, I hope you will treasure this precious time, chase your dreams with courage, and write your own amazing story!', 'The rest you will find out.']] },
  imported: { task: 'rain', body: 'It was nine when the rain stopped. I closed my umbrella, walked to the lecture hall and opened the classroom door.\n\nClass had started. The teacher looked at me and pointed to the back row.\n\nI sat down. My shoes were wet.' },
  confirmed: [0, 2, 3],
  lead: 'rain',
  lock: { task: 'rain', text: 'The clock at the lecture hall had just reached nine.' },
  experiment: {
    version: 2,
    data: {
      title: 'One passage, three rewrites', facts: 'Keep the waiting for the bus. Add no people.', skill: 'Few adjectives. End on the sign.', notes: 'The third version is closest to how I write, but the start is still too hurried.',
      refs: [{ name: 'Sample · Platform', text: 'One of the platform lamps was broken. Everyone waited under the other.', role: 'Me' }],
      drafts: [
        { name: 'Version 1', role: 'AI', text: 'As the night deepened, the people on the platform waited anxiously for the arrival of the last bus.', verdict: 'Too much', review: '' },
        { name: 'Version 2', role: 'AI', text: 'Five people were left at the stop. All of them looked the same way.', verdict: 'Usable', review: 'Check the number' },
        { name: 'Version 3', role: 'Edited by me', text: 'Five people looked the same way. The number on the sign did not change.', verdict: 'Chosen', review: '' },
      ],
      current: 2, base: 0,
    },
  },
};
