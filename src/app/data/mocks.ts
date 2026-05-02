export interface Chat {
  id: string;
  name: string;
  lastMessage: string;
  time: string;
  avatarUrl?: string;
  unreadCount: number;
  isGroup: boolean;
  category?: "family" | "school" | "work" | "other" | "child" | "space";
}

export const MOCK_CHATS: Chat[] = [
  {
    id: "1",
    name: "Entwickler Team",
    lastMessage: "Max: Habt ihr das neue Update gesehen?",
    time: "10:30",
    avatarUrl: undefined,
    unreadCount: 3,
    isGroup: true,
    category: "space",
  },
  {
    id: "2",
    name: "Sarah Müller",
    lastMessage: "Können wir uns später treffen?",
    time: "09:45",
    avatarUrl: undefined,
    unreadCount: 1,
    isGroup: false,
    category: "child",
  },
  {
    id: "3",
    name: "Familie",
    lastMessage: "Mama: Bitte vergesst nicht einzukaufen",
    time: "Gestern",
    avatarUrl: undefined,
    unreadCount: 0,
    isGroup: true,
    category: "family",
  },
  {
    id: "4",
    name: "David Schmidt",
    lastMessage: "Danke für die Hilfe!",
    time: "Gestern",
    avatarUrl: undefined,
    unreadCount: 0,
    isGroup: false,
    category: "work",
  },
  {
    id: "5",
    name: "Anna Weber",
    lastMessage: "Das Foto ist ja cool",
    time: "Dienstag",
    avatarUrl: undefined,
    unreadCount: 0,
    isGroup: false,
    category: "other",
  },
  {
    id: "6",
    name: "Klassengruppe 10B",
    lastMessage: "Hausaufgaben Physik S. 42",
    time: "Montag",
    avatarUrl: undefined,
    unreadCount: 5,
    isGroup: true,
    category: "space",
  }
];
