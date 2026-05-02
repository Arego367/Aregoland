import { Contact } from "../types";

export const MOCK_CONTACTS: Contact[] = [
  {
    id: "1",
    name: "Leon",
    categories: ["child"],
    type: "individual",
    avatar: undefined,
    status: "Online vor 2 Std.",
    ageRating: 12,
    birthday: "30.06.2014"
  },
  {
    id: "2",
    name: "Anna Müller",
    categories: ["family"],
    type: "individual",
    avatar: undefined,
    phone: "+49 123 456789",
    email: "anna.mueller@example.com",
    address: "Musterstraße 1, Berlin",
    birthday: "15.03.1985"
  },
  {
    id: "3",
    name: "Thomas Weber",
    categories: ["work"],
    type: "individual",
    avatar: undefined,
    phone: "+49 987 654321",
    email: "t.weber@company.com"
  },
  {
    id: "4",
    name: "Martha Schmidt",
    categories: ["family"],
    type: "individual",
    avatar: undefined,
    phone: "+49 555 123456",
    address: "Gartenweg 5, München",
    birthday: "22.08.1952"
  },
  // Added from Chat List
  {
    id: "5",
    name: "Entwickler Team",
    categories: ["work"],
    type: "group",
    avatar: undefined,
    groupAdmin: "Thomas Weber",
    groupCreator: "Thomas Weber",
    groupManagers: ["Anna Müller"]
  },
  {
    id: "6",
    name: "Sarah Müller",
    categories: ["friends"],
    type: "individual",
    avatar: undefined,
    birthday: "07.11.1993"
  },
  {
    id: "7",
    name: "Familie",
    categories: ["family"],
    type: "group",
    avatar: undefined,
    groupCreator: "Du",
    groupAdmin: "Du",
    groupManagers: ["Anna Müller", "Martha Schmidt"]
  },
  {
    id: "8",
    name: "David Schmidt",
    categories: ["work"],
    type: "individual",
    avatar: undefined,
  },
  {
    id: "9",
    name: "Anna Weber",
    categories: ["other"],
    type: "individual",
    avatar: undefined,
  },
  {
    id: "10",
    name: "Klassengruppe 10B",
    categories: ["school"],
    type: "group",
    avatar: undefined,
    groupCreator: "Herr Müller",
    groupAdmin: "Leon",
  }
];
