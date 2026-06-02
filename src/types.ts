export interface User {
  uid: string;
  displayName: string;
  email: string;
  photoURL: string;
  status: string;
  lastSeen: any;
}

export interface Message {
  id: string;
  text: string;
  imageUrl?: string;
  senderId: string;
  receiverId: string;
  timestamp: any;
}
