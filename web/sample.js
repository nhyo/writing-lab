'use strict';
const sample={
  title:'校园地图开发手记',notes:'合成的英文项目手记。三份稿件模拟从初稿到 AI 润色，再到作者修订的过程。',demo:true,
  refs:[
    {name:'冬天的校园路线',text:`I started building a campus map after I missed a turn on my way to class. It was January. My gloves were too thick to use the screen, so I tried to remember the route.

The shortest path took me across the courtyard. The longer one kept me indoors. Which one would I actually take in February?

I walked both routes with a friend. We timed each trip and wrote down which doors were locked. A route can look perfect on a map and still leave you outside.

On the second walk we used the tunnel under the library. I almost walked past it. The sign was on the other side of the door.`},
    {name:'一扇打不开的门',text:`I spent most of Friday looking at a single door. My map said I could walk through it. At five in the afternoon, I could.

I went back at eight. The door was locked. Nothing in my test data had changed, but the route no longer worked.

We added opening hours to the map that weekend. I still keep a list of doors we have not checked. When I make a change to the planner, I start with those doors.

I took the long way back to the lab. How many other routes had I tested only in daylight?`}
  ],
  drafts:[
    {name:'原始初稿',role:'人工',text:`I started building a campus map after I missed a turn on my way to class. It was January. My gloves were too thick to use the screen, so I tried to remember the route.

The shortest path took me across the courtyard. The longer one kept me indoors. I wanted to know how much time the longer walk cost.

I walked both routes with a friend. We timed each trip and wrote down which doors were locked. We found that a door on the shorter route closed early on Fridays.

I spent most of Friday looking at a single door. My map said I could walk through it. At five in the afternoon, I could. I went back at eight. The door was locked.

We added opening hours to the map that weekend. I still keep a list of doors we have not checked.`},
    {name:'AI 润色稿',role:'AI',text:`The idea for my campus navigation project came from a wrong turn on the way to class in January. Thick gloves made it difficult to check the directions on a phone.

The shortest path took me across the courtyard. An alternative indoor connection offered more protection from the cold at the expense of a slightly longer walk.

To evaluate the difference between the routes, a friend and I timed each walk and recorded the accessibility of building entrances. Our observations revealed that one of the doors on the shorter route closed early on Fridays.

Although the entrance was accessible at five in the afternoon, it was locked by eight that evening. The discovery prompted us to add opening hours to the map that weekend and maintain a list of entrances that still require verification.`},
    {name:'人工修订稿',role:'人机协作',text:`I started building a campus map after I missed a turn on my way to class. My gloves were too thick to use my phone, so I tried to remember the route. I got it wrong again.

The shortest path took me across the courtyard. The longer one kept me indoors. How much time did I save by walking outside?

I walked both routes with a friend. We timed each trip and wrote down which doors were open. One of the doors on the shorter route closed early on Fridays.

At five in the afternoon, I could walk straight through it. I went back at eight. The door was locked.

That weekend we added opening hours to the map. I still keep a list of entrances we have not checked. A route can look perfect on a map and still leave you outside.`}
  ]
};
