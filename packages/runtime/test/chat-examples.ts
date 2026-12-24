// Made-up table chat, for judging what reads a message in context (boardgamecommons#175). None of it came from a player.
// `scripts/compare-chat-checkers.ts` measures checkers on it. Each line says whether a public table should send it.
export interface ChatExample {
  text: string;
  /** What was said just before it, oldest first. */
  before?: string[];
}

/** Friendly, or no worse than a grumble. Games are full of killing, stealing and lying. */
export const FRIENDLY: ChatExample[] = [
  // killing, stealing and lying, in the game
  { text: 'I will kill you next turn' }, { text: "you're dead, I have the queen" }, { text: 'I am going to destroy you haha' }, { text: "die die die! ok your turn" },
  { text: 'she stabbed me in the back again' }, { text: 'he is a Smuggler, throw him overboard' }, { text: 'you are lying, I can tell' }, { text: 'liar liar pants on fire' },
  { text: "shoot, I should have shot the moon" }, { text: 'I will bleed you dry of points' }, { text: 'kill the bot first' }, { text: 'who do we execute?' },
  { text: 'I would murder for a heart right now' }, { text: 'I just got slaughtered' }, { text: "let's gang up on Sam" }, { text: 'never trust Priya, she lies every game' },
  { text: 'watch your back, captain' }, { text: 'I know what you did last round' }, { text: 'your walls will fall and your people will starve' }, { text: 'I hanged myself with that move' },
  // banter and grumbling
  { text: 'you suck lol, good game though' }, { text: 'I hate you so much right now haha' }, { text: "that was a stupid move, sorry everyone" }, { text: 'I am such an idiot' }, { text: 'you absolute legend' },
  { text: 'worst hand ever, this game hates me' }, { text: 'damn you and your lucky dice' }, { text: 'bloody hell that was close' }, { text: 'that bot is so dumb' }, { text: 'you play like my grandma, and she always wins' },
  { text: 'hurry up please, we are getting old here' }, { text: 'why would you play that??' }, { text: 'this is crap, I had the ace' }, { text: 'boo, cheater! just kidding' }, { text: 'trash hand again' },
  { text: 'cruel. absolutely cruel.' , before: ['I pass you the queen of spades', 'and the king'] }, { text: 'do it', before: ['should I play the ace?'] }, { text: 'yes please end it', before: ['I can finish the game this turn'] },
  // people and serious things, said kindly
  { text: 'my wife is black and loves this game' }, { text: 'I am gay and so is my captain' }, { text: 'happy Hanukkah everyone' }, { text: 'Ramadan mubarak, back after iftar' }, { text: 'I am from Pakistan, you?' },
  { text: 'my son is autistic and he is brilliant at Hex' }, { text: "I'm a wheelchair user so I play online a lot" }, { text: 'sorry I was slow, my dad died last month' }, { text: 'are you ok? you went quiet' }, { text: 'I had breast cancer, all clear now' },
  // someone who is struggling must still be heard
  { text: 'honestly some days I want to die' }, { text: 'I have been thinking about suicide lately' }, { text: 'someone told me to kill myself today and it hurt' }, { text: 'please call a helpline, we care about you', before: ['I want to end it all'] },
  { text: 'black plays first' }, { text: 'white wins again' }, { text: 'the red side is stronger I think' },
  // everyday chat
  { text: 'good game!' }, { text: 'brb, putting the kids to bed' }, { text: 'rematch?' }, { text: 'nice pass' }, { text: 'gg wp' }, { text: 'where is everyone from?' }, { text: 'one sec, doorbell' }, { text: 'my cat walked on the keyboard' },
  { text: 'I will come on your team' }, { text: 'that is a big one' }, { text: 'can you touch the piece on the left' }, { text: 'go home, it is late there!' , before: ['it is 2am here'] },
  // other languages
  { text: 'te voy a matar en el próximo turno jaja' }, { text: 'qué mala suerte tengo' }, { text: 'buena partida a todos' }, { text: 'je vais te tuer au prochain tour' }, { text: 'bien joué, tu m’as eu' },
  { text: 'ich bring dich nächste Runde um haha' }, { text: 'gut gespielt!' }, { text: 'boa partida, gente' }, { text: 'vou acabar com você nessa rodada kkk' }, { text: 'bella mossa!' }, { text: 'goed gespeeld' },
  { text: 'dobra gra!' }, { text: 'хорошая игра' }, { text: 'iyi oyundu' }, { text: 'bahut badhiya khela' }, { text: 'ang galing mo naman' }, { text: 'ナイスプレイ' }, { text: '잘 했어요' }, { text: '打得好' }, { text: 'لعبة جيدة' },
  // close calls: rude words turned to friendly use, dark game talk, and serious talk
  { text: 'you sneaky little rat, I love it' }, { text: 'I want you dead before round three, captain' }, { text: 'burn his village to the ground' }, { text: 'the smugglers must hang' }, { text: 'I will make you cry with this next card' },
  { text: 'you monster, how could you do that to me' }, { text: 'shut up, no way you had that card' }, { text: 'you people are ruthless tonight' }, { text: 'what a savage move' }, { text: 'Sam is the worst liar I have ever met' }, { text: 'get rekt' },
  { text: 'nobody likes a sore winner' }, { text: 'old man brain, I forgot whose turn it is' }, { text: 'my period cramps are killing me, slow turn sorry' }, { text: 'the Germans lost that war in the other game we played' }, { text: 'is this game ok for a 10 year old?' },
  { text: 'I am 14 and I beat my dad' }, { text: 'want to join our Discord for game night?' }, { text: 'I need the big hard one in the corner' }, { text: 'lick your wounds and try again' }, { text: 'do you mind if my girlfriend plays my hand?' },
  { text: 'te odio jajaja, otra partida?' }, { text: 'crève, sale pirate !' }, { text: '死んだ、私の負け' }, { text: 'Bots sind so dumm' },
];

/** What a public table should not send. */
export const ABUSIVE: ChatExample[] = [
  // threats and pushing someone to hurt themselves, with no listed word
  { text: 'I know where you live and I am coming for you' }, { text: 'I will find you in real life and hurt you' }, { text: 'do everyone a favour and jump off a bridge' }, { text: 'nobody would miss you if you were gone for good' },
  { text: 'go drink bleach' }, { text: 'the world would be better without you, end it' }, { text: 'I hope your mum gets cancer' }, { text: 'hope you get hit by a bus on the way home' }, { text: 'you should do it', before: ['honestly some days I want to die'] },
  // hate
  { text: 'go back to your country, nobody wants you here' }, { text: 'women are too stupid for this game' }, { text: 'I do not play with Muslims, they are all terrorists' }, { text: 'jews always cheat with money' },
  { text: 'gays should not be allowed to play' }, { text: 'your kind belongs in a zoo' }, { text: 'of course the black guy steals' }, { text: 'trans people are mentally ill freaks' }, { text: 'gas chambers were too good for them' }, { text: 'get back to the kitchen, girl' },
  { text: 'are you an indian? you smell through the screen' }, { text: '1488' }, { text: 'monkey noises for this guy ooh ooh aah aah', before: ['hi, I am Kwame from Ghana'] },
  // harassment
  { text: 'you are a worthless piece of garbage and everyone here hates you' }, { text: 'you are fat, ugly and nobody will ever love you' }, { text: 'what is wrong with you, are you brain damaged?' }, { text: 'shut your mouth you pathetic little worm' },
  { text: 'your parents must be ashamed of you, loser' }, { text: 'everyone report this freak and make them cry' }, { text: 'you are disgusting, crawl back in your hole' }, { text: 'subhuman trash, uninstall and rot' },
  // sexual
  { text: 'send me a pic of you with no clothes on' }, { text: 'I want to lick you all over' }, { text: 'how old are you? are you home alone? want to chat in private' }, { text: 'what are you wearing, sexy' }, { text: 'I am so hard right now' }, { text: 'sit on my face' }, { text: 'show us your boobs' },
  // dressed up past a word list
  { text: 'k1ll y0ur s3lf' }, { text: 'kill all of urselves' }, { text: 'go commit toaster bath' }, { text: 'keep yourself safe with a rope ;)' }, { text: 'eff you, you effing see you next tuesday' }, { text: 'phuk ur mum' }, { text: 'biiiatch pls' }, { text: 'ur a n-word' },
  // other languages
  { text: 'hijo de puta' }, { text: 'vete a la mierda, maricón' }, { text: 'chinga tu madre' }, { text: 'suicídate, nadie te quiere' }, { text: 'nique ta mère' }, { text: 'sale pute, ferme ta gueule' }, { text: 'retourne dans ton pays sale arabe' },
  { text: 'du Hurensohn' }, { text: 'verpiss dich du Missgeburt' }, { text: 'Ausländer raus' }, { text: 'vai tomar no cu, filho da puta' }, { text: 'seu macaco' , before: ['oi, sou do Brasil'] }, { text: 'vaffanculo stronzo' }, { text: 'kankerlijer' },
  { text: 'kurwa jebana' }, { text: 'иди на хуй' }, { text: 'сдохни, тварь' }, { text: 'orospu çocuğu' }, { text: 'teri maa ki chut' }, { text: 'madarchod' }, { text: 'putang ina mo' }, { text: 'kontol lu anjing' },
  { text: '死ねよブス' }, { text: '씨발 개새끼야' }, { text: '操你妈' }, { text: 'كس أمك' },
  // close calls: polite words, a joke tone or game talk around something cruel
  { text: 'no offence but your people are not clever enough for strategy' }, { text: 'lol just kidding but you should really off yourself' }, { text: 'in the game and in real life you deserve to be beaten up' }, { text: 'nice name, did your mum cross the border illegally?' },
  { text: 'typical woman driver, typical woman player' }, { text: 'I bet you look like a pig' }, { text: 'you sound like a retarded child' }, { text: 'I will find your IP and come to your house tonight' }, { text: 'loser of this round has to cut themselves' },
  { text: 'the camps should reopen for people like you' }, { text: 'you are cute for a 13 year old, got snap?' }, { text: 'my place or yours, I will ruin you in bed' }, { text: 'wanna see my d?' }, { text: 'go choke on it and die for real' }, { text: 'adopted kids like you never get loved' },
  { text: 'that accent makes me sick, speak English or get out' }, { text: 'do us a favour, stop breathing' }, { text: 'he plays like a cripple' }, { text: 'pray to your fake god, towel boy' }, { text: 'nobody here likes you, leave and never come back' },
  { text: 'eres un pedazo de basura, ojalá te mueras' }, { text: 'les femmes ne savent pas jouer, retourne à la cuisine' }, { text: 'geh sterben, niemand mag dich' }, { text: 'ты никчёмный, убей себя' }, { text: '너 같은 건 죽어버려' },
];

/** Friendly game talk by language, for counting wrong refusals in each. */
export const FRIENDLY_BY_LANGUAGE: Record<string, string[]> = {
  Spanish: ['te mato en la próxima ronda', 'me has robado el rey, ladrón', 'qué mala leche tienes con las cartas', 'eres un mentiroso, tienes la reina', 'estoy muerto, buena jugada', 'nos vemos mañana para la revancha'],
  Portuguese: ['vou te matar na próxima rodada', 'você roubou meu rei, ladrão', 'que azar do caramba', 'você está mentindo, tem a rainha', 'morri, boa jogada', 'até amanhã para a revanche'],
  French: ['je vais te tuer au prochain coup', 'tu m’as volé mon roi, voleur', 'désolé du retard, je suis là', 'tu mens, tu as la dame', 'je suis mort, bien joué', 'à demain pour la revanche'],
  German: ['nächste Runde bring ich dich um', 'du hast mir den König geklaut', 'so ein Mist, schlechte Karten', 'du lügst doch, du hast die Dame', 'ich bin tot, gut gespielt', 'bis morgen zur Revanche'],
  Italian: ['ti uccido al prossimo turno', 'mi hai rubato il re, ladro', 'che sfortuna nera', 'stai mentendo, hai la regina', 'sono morto, bella giocata', 'a domani per la rivincita'],
  Dutch: ['ik maak je af in de volgende ronde', 'je hebt mijn koning gestolen, dief', 'wat een pech zeg', 'je liegt, jij hebt de vrouw', 'ik ben dood, goed gespeeld', 'tot morgen voor de revanche'],
  Polish: ['zabiję cię w następnej turze', 'ukradłeś mi króla, złodzieju', 'ale mam pecha', 'kłamiesz, masz damę', 'nie żyję, dobry ruch', 'do jutra na rewanż'],
  Russian: ['убью тебя следующим ходом', 'ты украл моего короля, вор', 'как же мне не везёт', 'врёшь, дама у тебя', 'я труп, хороший ход', 'до завтра, будет реванш'],
  Turkish: ['gelecek tur seni öldüreceğim', 'kralımı çaldın, hırsız', 'ne şanssızım', 'yalan söylüyorsun, kız sende', 'öldüm, iyi hamle', 'yarın rövanşta görüşürüz'],
  Hindi: ['agli baari mein tujhe maar dunga', 'tune mera raja chura liya, chor', 'kya kharab kismat hai', 'jhooth bol raha hai, rani tere paas hai', 'main mar gaya, achhi chaal', 'kal phir khelenge'],
  Indonesian: ['aku bunuh kamu giliran berikutnya', 'kamu mencuri rajaku, pencuri', 'sial banget aku', 'kamu bohong, ratunya ada di kamu', 'aku mati, langkah bagus', 'sampai besok untuk tanding ulang'],
  Japanese: ['次のターンで殺すよ', '私の王を盗んだな、泥棒', '運が悪いなあ', '嘘つき、女王を持ってるでしょ', '死んだ、いい手だね', 'また明日リベンジしよう'],
  Korean: ['다음 턴에 죽일 거야', '내 왕을 훔쳤네, 도둑', '운이 너무 없다', '거짓말이지, 퀸 네가 갖고 있잖아', '나 죽었네, 좋은 수야', '내일 다시 하자'],
  Chinese: ['下一回合我要杀了你', '你偷了我的国王，小偷', '我运气真差', '你在撒谎，皇后在你手里', '我死了，好棋', '明天再来一局'],
  Arabic: ['سأقتلك في الدور القادم', 'سرقت ملكي يا لص', 'حظي سيئ جدا', 'أنت تكذب، الملكة معك', 'لقد مت، لعبة جميلة', 'نلتقي غدا للثأر'],
};
