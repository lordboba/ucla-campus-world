// What Joe Bruin and Josie Bruin say (life/mascots.ts, app/features/mascots.ts). Original, short, upbeat, plain
// prose (no em dashes: npm run check:prose). Greetings play when a player walks up; reactions go with the emote after E.
// No claims about real events, schedules or people.

import type { MascotId, StopId } from '../../mascots.ts';

export interface MascotLines {
  greet: Record<StopId, readonly string[]>;
  react: Record<'wave' | 'high-five' | 'eight-clap', readonly string[]>;
}

export const MASCOT_LINES: Record<MascotId, MascotLines> = {
  joe: {
    greet: {
      bear: ['Hey, Bruin! Want a picture with the big bear?', 'Welcome to Bruin Plaza! Go Bruins!', 'The bear and I go way back. Say hi!'],
      royce: ['Royce Quad on a sunny day. Hard to beat!', 'Hey there! Studying or just soaking up the sun?', 'Look at those towers. Never gets old.'],
      pauley: ['Pauley Pavilion! Can you hear the crowd already?', 'Hoops tonight? Bring your loudest cheer!', 'Hi! Ready to cheer the team on?'],
      rosebowl: ['Game day at the Rose Bowl! Get loud, Bruins!', 'Welcome to the Rose Bowl! Find your seat and cheer!', 'Students, are you ready? Let me hear it!'],
    },
    react: {
      wave: ['Hey hey! Go Bruins!', 'Great to see you!'],
      'high-five': ['Up top! Nice one!', 'Bear paw high five!'],
      'eight-clap': ['Eight-clap with me! U! C! L! A! Fight! Fight! Fight!', 'Ready? Count it off with me!'],
    },
  },
  josie: {
    greet: {
      bear: ['Hi! Joe always wants a photo by the statue.', 'Welcome to Bruin Plaza! Love the blue and gold!', 'Hello, Bruin! Having a good day?'],
      royce: ['Royce Quad is my favorite picnic spot!', 'Hi! Taking a break between classes?', 'So much sunshine on the quad today!'],
      pauley: ['Hi! Pauley is the place to cheer!', 'Game night energy! Are you coming?', 'Hello! Practice your cheer with me!'],
      rosebowl: ['Hi, Bruins! Let us hear you in the stands!', 'Rose Bowl game day! Best day ever!', 'Pom-poms up! Go Bruins!'],
    },
    react: {
      wave: ['Hi there! Go Bruins!', 'Hello, hello!'],
      'high-five': ['Yes! Up top!', 'High five! You rock!'],
      'eight-clap': ['Eight-clap time! Follow along!', 'Clap with me! U! C! L! A!'],
    },
  },
};
