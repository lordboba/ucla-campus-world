// Each row is an editorial tier, from familiar to deep cut.
// A pipe separates a display name from its accepted alternatives.
const dining = 'https://dining.ucla.edu/dining-locations/'
const union = 'https://www.asucla.ucla.edu/locations/'
const housing = 'https://housing.ucla.edu/campus-buildings'
const alumni = 'https://alumni.ucla.edu/you-see-la-central-campus/'
const traditions = 'https://newstudents.ucla.edu/transition-programs/traditions-keeper/'
const majors = 'https://admission.ucla.edu/apply/majors'
const titles = 'https://uclabruins.com/ncaa-championships'
const bus = 'https://transportation.ucla.edu/getting-around-campus/bruinbus'

function question(id, prompt, url, ...tiers) {
  const answers = tiers.flatMap((row, tier) => row.map(entry => {
    const [name, ...aliases] = entry.split('|')
    return { name, aliases, tier }
  }))
  return { id, prompt, url, answers }
}

export const groups = {
  'Food run': [
    question('coffee', 'Name a coffeehouse in the 2022 Bruin Barista program.', 'https://www.asucla.ucla.edu/pressreleases/save-up-to-40-on-coffee-across-asucla-coffeehouses-with-the-newly-expanded-bruin-barista-membership',
      ['Kerckhoff Coffeehouse|Kerckhoff|Kerckhoff Coffee|Kerckhoff Cafe'],
      ['Bruin Buzz|Buzz', 'Anderson Café|Anderson', 'Jimmy’s|Jimmys Coffeehouse|Jimmy'],
      ['Music Café|Music', 'Café 451|451'],
      ['Southern Lights', 'Café Synapse|Synapse']),
    question('buffet', 'Name an all-you-care-to-eat dining hall on the Hill.', dining,
      ['Bruin Plate|B Plate|BPlate dining|BP'],
      ['De Neve Restaurant|De Neve|De Neve Dining|De Neve Dining Hall'],
      ['Epicuria at Covel|Epicuria|Covel|Epi|Epic'],
      ['Feast at Rieber|Feast|Rieber|Feast Rieber']),
    question('takeout', 'Name a quick-service spot on UCLA Dining’s menu. No food trucks!', dining,
      ['The Study at Hedrick|Study|Study at Hedrick|Hedrick Study', 'Rendezvous|Rende|Rendez|Rende East|Rende West|Rendezvous East|Rendezvous West'],
      ['Bruin Café|B Cafe|BCaf', 'Café 1919|1919'],
      ['The Drey|Drey', 'Epicuria at Ackerman|Epicuria|Epi|Ackerman Epicuria|Epic at Ackerman'],
      ['Bruin Bowl|B Bowl']),
    question('terrace', 'Name a restaurant in Ackerman’s first-floor Terrace Food Court.', union,
      ['Panda Express|Panda'],
      ['Epicuria|Epicuria at Ackerman|Epi', 'Wetzel’s Pretzels|Wetzels|Wetzel Pretzels'],
      ['Next Level Veggie Grill|Veggie Grill|Next Level', 'Lollicup Fresh|Lollicup'],
      ['Sambazon|Sambazon Acai Bowls', 'Greenhouse']),
    question('avenue', 'Name a food or coffee spot on Ackerman’s Avenue A.', union,
      ['Taco Bell'], ['Carl’s Jr.|Carls Junior|Carl Jr'],
      ['Bruin Buzz|Buzz'], ['Kikka Sushi|Kikka'])
  ],
  'Campus map': [
    question('central', 'Name a landmark in UCLA Alumni’s Central Campus photo quiz.', alumni,
      ['Royce Hall|Royce', 'Powell Library|Powell', 'Janss Steps|Janss|Tongva Steps|Tongva|The 87'],
      ['Haines Hall|Haines', 'Kaplan Hall|Kaplan|Humanities Building|Kinsey Hall', 'Kerckhoff Hall|Kerckhoff'],
      ['Glorya Kaufman Hall|Kaufman|Kaufman Hall', 'Moore Hall|Moore', 'Student Activities Center|SAC'],
      ['Gimbel Flagpole|Gimbel|Flagpole', 'Shapiro Fountain|Shapiro|Shirley and Ralph Shapiro Fountain|The Graduate']),
    question('original', 'Name one of the four original Westwood campus buildings from 1929.', alumni,
      ['Royce Hall|Royce|Josiah Royce Hall'],
      ['Powell Library|Powell|Library Building|College Library'],
      ['Haines Hall|Haines|Chemistry Building'],
      ['Kaplan Hall|Kaplan|Renée and David Kaplan Hall|Kinsey Hall|Kinsey|Humanities Building|Physics Biology Building']),
    question('classic', 'Name a classic residence hall on the Hill. No deluxe halls!', housing,
      ['Dykstra Hall|Dykstra'], ['Rieber Hall|Rieber'], ['Sproul Hall|Sproul'], ['Hedrick Hall|Hedrick']),
    question('deluxe', 'Name a deluxe residence hall on the Hill.', housing,
      ['Olympic Hall|Olympic', 'Centennial Hall|Centennial'],
      ['Sproul Cove|Cove|Sproul Cove Hall', 'Sproul Landing|Landing|Sproul Landing Hall'],
      ['De Neve Gardenia|Gardenia|Gardenia Hall'], ['De Neve Holly|Holly|Holly Hall']),
    question('plaza', 'Name a residential plaza complex on the Hill.', housing,
      ['De Neve Plaza|De Neve'], ['Sunset Village|Sunset|SV'],
      ['Rieber Terrace|Terrace|RT', 'Rieber Vista|Vista|RV'], ['Hedrick Summit|Summit|HS'])
  ],
  'Study break': [
    question('schools', 'Name a UCLA school or college with undergraduate majors.', majors,
      ['The College|College of Letters and Science|Letters and Science|L&S|College of Letters Science', 'Samueli School of Engineering|Engineering|Samueli|HSSEAS|School of Engineering|Henry Samueli School of Engineering and Applied Science'],
      ['School of the Arts and Architecture|Arts and Architecture|Arts|Art|Architecture|Arts and Arch', 'Joe C. Wen School of Nursing|Nursing|School of Nursing|Wen'],
      ['Herb Alpert School of Music|Herb Alpert|Music|School of Music', 'School of Theater, Film and Television|TFT|Film|Theater|Theatre|Theater Film and Television'],
      ['Luskin School of Public Affairs|Luskin|Public Affairs|School of Public Affairs', 'School of Education and Information Studies|Education|Education and Information Studies|Ed and IS|GSEIS']),
    question('libraries', 'Name a UCLA library. The usual student nicknames count!', 'https://www.library.ucla.edu/visit/locations/',
      ['Powell Library|Powell|Night Powell|College Library', 'Charles E. Young Research Library|YRL|Young|Young Research Library|Young Library|Charles Young Research Library|Research Library'],
      ['Louise M. Darling Biomedical Library|Biomed|Biomedical|Biomed Library|Biomedical Library|Darling Biomedical Library',
        'Science and Engineering Library|SEL|Boelter|Boelter Library|Engineering Library|Science & Engineering|SEL Boelter|SEL Geology',
        'Hugh and Hazel Darling Law Library|Law|Law Library|Darling Law Library'],
      ['Arts Library|Art Library|Arts', 'Walter H. Rubsamen Music Library|Music Library|Music|Rubsamen',
        'Eugene and Maxine Rosenfeld Management Library|Management|Management Library|Rosenfeld|Rosenfeld Library|Anderson Library|Rosenfeld Management Library'],
      ['Richard C. Rudolph East Asian Library|East Asian|East Asian Library|EAL|Rudolph',
        'William Andrews Clark Memorial Library|Clark|Clark Library|Clark Memorial Library',
        'Gonda Family Library|Gonda|Gonda Library', 'American Indian Studies Center Library|AISC|AISC Library',
        'Asian American Studies Center Library|AASC Library|AASC', 'Chicano Studies Research Center Library|CSRC Library|CSRC',
        'Bunche Center Library|Bunche|Bunche Library|Ralph J Bunche Center for African American Studies Library and Media Center',
        'Library Special Collections|Special Collections|LSC']),
    question('engineering', 'Name a bachelor’s major at UCLA Samueli Engineering.', majors,
      ['Computer Science|CS|Comp Sci'],
      ['Mechanical Engineering|Mechanical|Mech E|ME', 'Electrical Engineering|Electrical|EE', 'Aerospace Engineering|Aerospace|Aero'],
      ['Civil Engineering|Civil|CE', 'Chemical Engineering|Chemical|Chem E', 'Bioengineering|Bio E', 'Computer Engineering|Comp E'],
      ['Materials Engineering|Materials|Mat E|MSE|Materials Science and Engineering', 'Computer Science and Engineering|CSE|Computer Science Engineering']),
    question('music', 'Name an undergraduate major in the Herb Alpert School of Music.', majors,
      ['Music Performance|Performance'], ['Music Education|Music Ed', 'Music Industry|Industry', 'Music Composition|Composition'],
      ['Global Jazz Studies|Jazz|Jazz Studies', 'Musicology'], ['Ethnomusicology|Ethno']),
    question('art', 'Name a major in UCLA’s School of the Arts and Architecture.', majors,
      ['Art', 'Architectural Studies|Architecture'], ['Dance', 'Design'],
      ['Games|Game Design', 'World Arts and Cultures|WAC'], ['Computational Art|Computational Arts', 'Individual Field of Concentration in the Arts and Architecture|Individual Field of Concentration'])
  ],
  'Game day': [
    question('both', 'Name a sport where UCLA men and women have both won NCAA team titles.', titles,
      ['Basketball|Hoops|BBall', 'Volleyball|Indoor Volleyball'],
      ['Gymnastics|Gym', 'Soccer'],
      ['Water Polo|Polo', 'Tennis'],
      ['Golf', 'Outdoor Track and Field|Track|Track and Field|Outdoor Track|Track Field']),
    question('venue', 'Name a UCLA home sports venue listed by UCLA Athletics.', 'https://uclabruins.com/facilities',
      ['Pauley Pavilion|Pauley|Pauley Pavillion', 'Rose Bowl|Rose Bowl Stadium'],
      ['Drake Stadium|Drake|Drake Track', 'Jackie Robinson Stadium|Jackie Robinson|JRS', 'John Wooden Center|Wooden|JWC|Wooden Center'],
      ['Easton Stadium|Easton', 'Wallis Annenberg Stadium|Annenberg|Annenberg Stadium', 'Los Angeles Tennis Center|LATC|LA Tennis Center'],
      ['Mapes Beach|Mapes', 'Spieker Aquatics Center|Spieker|Dirks Pool|Spieker Aquatic Center', 'UCLA Boathouse|Boathouse', 'Bel-Air Country Club|Bel Air']),
    question('champion', 'Name a sport in which UCLA has won an NCAA team title.', titles,
      ['Basketball|Hoops|BBall', 'Gymnastics|Gym'],
      ['Volleyball|Indoor Volleyball|VB', 'Soccer', 'Softball', 'Baseball'],
      ['Water Polo|Polo', 'Tennis', 'Beach Volleyball|Sand Volleyball'],
      ['Golf', 'Track and Field|Track|Indoor Track|Outdoor Track|Outdoor Track and Field|Indoor Track and Field|Track Field', 'Swimming and Diving|Swimming|Swim|Swim and Dive|Swimming Diving']),
    question('hoops', 'Give a year UCLA won the men’s NCAA basketball championship.', titles,
      ['1995|95', '1964|64'], ['1975|75', '1972|72', '1973|73'],
      ['1967|67', '1968|68', '1969|69'], ['1965|65', '1970|70', '1971|71']),
    question('gym', 'Give a year UCLA won the women’s NCAA gymnastics team title.', titles,
      ['2018|18'], ['2010|10', '2004|04'], ['2003|03', '2001|01'], ['1997|97', '2000|00'])
  ],
  'Traditions': [
    question('lead', 'Name a group on the True Bruin “Campus Leadership” checklist.', traditions,
      ['Student Media|Daily Bruin|Bruin Life|UCLA Radio|Radio', 'USAC|Undergraduate Student Association Council|Undergraduate Students Association Council'],
      ['Student Alumni Association|SAA', 'Residential Life|Res Life|RA|Resident Assistant', 'Fraternity and Sorority Life|Greek Life|IFC|Panhellenic'],
      ['UniCamp', 'Volunteer Center', 'Undergraduate Admission|Campus Tours|Cub Tours|Bruin Ambassadors', 'New Student and Transition Programs|NSTP|NSA|New Student Advisor', 'Community Service Office|CSO', 'EMT|Emergency Medical Technician'],
      ['Pediatric AIDS Coalition|PAC', 'Bruin Leaders Project|BLP', 'Center for Accessible Education|CAE', 'BruinWoods', 'AAP|Academic Advancement Program', 'Honor Societies']),
    question('culture', 'Name a museum, venue or food stop on the True Bruin arts and culture list.', traditions,
      ['Hammer Museum|Hammer', 'Diddy Riese|Diddys'],
      ['Fowler Museum|Fowler', 'Getty Center|Getty'],
      ['Westwood Village Farmers Market|Westwood Farmers Market', 'UCLA Farmers Market|Campus Farmers Market'],
      ['Freud Playhouse|Freud', 'Center for the Art of Performance|CAP|CAP UCLA']),
    question('spirit', 'Name an event or cheer on the True Bruin “UCLA Spirit” list.', traditions,
      ['Bruin Bash', 'Spring Sing'],
      ['Beat ’SC Bonfire and Rally|Beat SC|Beat USC|Bonfire|Beat SC Bonfire|Beat USC Bonfire|Beat SC Rally|Beat SC Bonfire Rally',
        '8-Clap Heard Around the World|8 Clap|Eight Clap|8 Clap Heard Round the World'],
      ['Fan Friday|Fan Fridays', 'Welcome to Bruin Life|WTBL', 'Bruintizing|Bruintized|Bruintization|Inverted Fountain', 'CHAMPED UP|UCLA Athletics Welcome'],
      ['Carpe Noctem', 'UCLA Geek Week|Geek Week', 'Transfer T-Shirt Exchange|T Shirt Exchange', 'UCLA T-Shirt Design Contest|T Shirt Design Contest']),
    question('ritual', 'Name one of the four rituals in ASUCLA’s guide to UCLA traditions.', 'https://www.asucla.ucla.edu/ucla/ucla-traditions',
      ['Getting Bruintized|Bruintized|Bruintizing|Bruintization|Becoming Bruintized|Inverted Fountain|Fountain'],
      ['Rubbing the bear’s paw|Bear Paw|Bruin Bear|Rub the paw|Rub the bears paw|Rub the bear paw|Bear’s paw|Rubbing the paw|Rubbing the bear paw|Bruin Bear paw'],
      ['First Thursdays|First Thursday|Westwood First Thursdays'], ['Ice blocking|Ice block|Ice blocking down Janss Steps|Iceblocking down Tongva Steps']),
    question('volunteer', 'Name a volunteer event or cause on the True Bruin checklist.', traditions,
      ['Volunteer Day'], ['Dance Marathon|DM', 'Bruin Day'],
      ['Relay for Life|UCLA Relay for Life', 'I Heart UCLA Week|I Heart UCLA|I Love UCLA Week'],
      ['One Bus One Cause|OBOC', 'Food Forward', 'Locks of Love', 'Teaching Kitchen Collaborative', 'UCLA Food Closet|Food Closet', 'Blood Drive|Blood and Platelet Center|Donate Blood', 'CPO|Community Programs Office', 'Ronald Reagan UCLA Medical Center|UCLA Medical Center'])
  ],
  'Getting around': [
    question('highlights', 'Name a landmark on the True Bruin “Campus Highlights” checklist.', traditions,
      ['Royce Hall|Royce', 'Bruin Bear|Bear|Bruin Bear Statue|Bruin Statue'],
      ['Murphy Sculpture Garden|Sculpture Garden|Franklin D Murphy Sculpture Garden', 'Mathias Botanical Garden|Botanical Garden|Mildred E Mathias Botanical Garden|Botanical Gardens'],
      ['John Wooden Statue|Wooden Statue|John Wooden', 'UCLA Planetarium|Planetarium'],
      ['Geology Building|Geology|Dinosaur fossils']),
    question('outdoors', 'Name a place on the True Bruin “Recreation & Outdoors” checklist.', traditions,
      ['John Wooden Center|Wooden Center|Wooden|JWC'], ['Bruin Plaza'],
      ['Sunset Canyon Recreation Center|Sunset Rec|Sunset Canyon|Sunset|SCRC'],
      ['Marina Aquatic Center|Marina|MAC|Marina Del Rey']),
    question('pass', 'Name a transit agency covered by the Bruin U-Pass.', 'https://transportation.ucla.edu/getting-to-ucla/public-transit/bruin-u-pass',
      ['LA Metro|Metro|Los Angeles Metro|Metro Bus|Metro Rail|Metro Micro|LACMTA', 'Santa Monica Big Blue Bus|Big Blue Bus|BBB|Santa Monica'],
      ['Culver CityBus|Culver City|Culver Bus|CCB', 'LADOT Commuter Express|LADOT|Commuter Express'],
      ['Long Beach Transit|LBT|Long Beach', 'Santa Clarita Transit|Santa Clarita'],
      ['Antelope Valley Transit|Antelope Valley Transit Authority|AVTA|Antelope Valley']),
    question('weyburn', 'Name a stop in either direction on the U1 Weyburn BruinBus.', bus,
      ['Weyburn Terrace|Weyburn'], ['Murphy Hall South|Murphy Hall|Murphy', 'Gateway Plaza|Gateway'],
      ['Medical Plaza|Med Plaza', 'Wyton South|Wyton', 'Parking Lot 36|Lot 36|36'],
      ['Gonda|Gonda Building', 'Molecular Science|Molecular Sciences|Molecular Sciences Building']),
    question('wilshire', 'Name a stop in either direction on the U2 Wilshire BruinBus.', bus,
      ['Wilshire Center', 'Westwood and Wilshire|Westwood Wilshire|Wilshire Westwood'],
      ['Murphy Hall North|Murphy Hall|Murphy', 'Westwood and Kinross|Westwood Kinross|Westwood Kinross North|Westwood Kinross South|Kinross'],
      ['Stein Plaza|Stein', 'Wyton North|Wyton', 'Parking Structure 2|Lot 2|PS2|Structure 2'],
      ['Botany|Botany Building', 'Westholme and Hilgard|Westholme Hilgard|Hilgard Westholme', 'Tiverton and Le Conte|Tiverton Le Conte|Le Conte Tiverton'])
  ],
  'Off the clock': [
    question('sculpture', 'Name an artist featured in the Hammer’s Murphy Sculpture Garden overview.', 'https://hammer.ucla.edu/collections/franklin-d-murphy-sculpture-garden',
      ['Auguste Rodin|Rodin', 'Alexander Calder|Calder'],
      ['Henry Moore|Moore', 'Barbara Hepworth|Hepworth'],
      ['Hans Arp|Arp|Jean Arp', 'David Smith|Smith', 'Deborah Butterfield|Butterfield'],
      ['Jacques Lipchitz|Lipchitz', 'Gerhard Marcks|Marcks']),
    question('filming', 'Name a client on UCLA’s campus filming list. Studios and brands count.', 'https://events.ucla.edu/filming-at-ucla/client-list',
      ['Warner Bros.|Warner Brothers|WB', 'HBO', 'ESPN', 'NBC Studios|NBC'],
      ['DreamWorks|DreamWorks Pictures', '20th Century Fox|Fox|Twentieth Century Fox', 'CBS Productions|CBS', 'Nickelodeon|Nick'],
      ['Columbia Pictures|Columbia', 'BBC', 'Food Network', 'Honda', 'Toyota', 'Adidas', 'Target'],
      ['Yahoo!', 'GQ', 'Wells Fargo', 'Sony Music', 'Nordstrom']),
    question('swim', 'Name a pool listed by UCLA Recreation.', 'https://recreation.ucla.edu/facilities/swimming-pools',
      ['Dirks Pool|Dirks|Spieker|Spieker Aquatics Center|Dirks Pool at Spieker Aquatics Center'],
      ['Student Activities Center Pool|SAC|SAC Pool|Student Activities Center'],
      ['Park Pool|Park|Sunset Park Pool', 'Family Pool|Family|Sunset Family Pool'],
      ['North Pool|North|Kaufman|Kaufman Hall|Kaufman Pool']),
    question('plants', 'Name a plant collection in the Mathias Botanical Garden.', 'https://www.botgard.ucla.edu/gardencollections-2/',
      ['Palms|Palm|Palm Trees', 'Ferns|Fern', 'California Native Plants|California|California Natives'],
      ['Ancient Forest', 'Hawaiian Native Plants|Hawaiian|Hawaii|Hawaiian Natives', 'Daniel C. Lynch Desert Collection|Desert|Desert Collection', 'Lilies|Lily'],
      ['Mediterranean Ecosystem|Mediterranean', 'Conifers|Conifer', 'Habitat Garden', 'Santa Monica Mountains'],
      ['Cycads|Cycad', 'Ornamental Monocots|Monocots', 'Subtropical Woodlands|Subtropical Woodland']),
    question('store', 'Name a UCLA Store outlet or service on Ackerman’s A-level.', 'https://www.uclastore.com/store-hours',
      ['Textbooks|UCLA Textbooks|Textbook Store'], ['Bruin Custom Print|Custom Print|BCP', 'Graduation Etc.|Graduation'],
      ['BookZone|Book Zone Books', 'Bruin Health Pharmacy|Pharmacy|Bruin Pharmacy'], ['Campus Photo Studio|Photo Studio'])
  ]
}

export const bank = new Map(Object.entries(groups).flatMap(([category, questions]) =>
  questions.map(q => [q.id, { ...q, category }])))
