import React, { useState, useEffect } from 'react';
import Sidebar from './Sidebar';
import ChatArea from './ChatArea';
import CallModal from './CallModal';
import { User } from '../types';
import { collection, query, where, onSnapshot, doc, getDoc } from 'firebase/firestore';
import { db } from '../firebase';
import { useAuth } from '../contexts/AuthContext';

export default function ChatLayout() {
  const { user: currentUser } = useAuth();
  const [selectedUser, setSelectedUser] = useState<User | null>(null);
  const [incomingCall, setIncomingCall] = useState<any>(null);
  const [callerUser, setCallerUser] = useState<User | null>(null);

  useEffect(() => {
    if (!currentUser) return;

    const q = query(
      collection(db, 'calls'),
      where('receiverId', '==', currentUser.uid)
    );

    const unsubscribe = onSnapshot(q, async (snapshot) => {
      // Find the first active call
      const activeCallDoc = snapshot.docs.find(doc => {
        const status = doc.data().status;
        return status === 'calling' || status === 'ringing' || status === 'connected';
      });

      if (activeCallDoc) {
        const callData = activeCallDoc.data();
        
        // Fetch caller info
        const callerSnap = await getDoc(doc(db, 'users', callData.callerId));
        if (callerSnap.exists()) {
          setCallerUser(callerSnap.data() as User);
          setIncomingCall({ id: activeCallDoc.id, ...callData });
        }
      } else {
        setIncomingCall(null);
        setCallerUser(null);
      }
    });

    return unsubscribe;
  }, [currentUser]);

  return (
    <div className="flex h-screen bg-gray-100 overflow-hidden">
      <Sidebar selectedUser={selectedUser} onSelectUser={setSelectedUser} />
      {selectedUser ? (
        <ChatArea selectedUser={selectedUser} onBack={() => setSelectedUser(null)} />
      ) : (
        <div className="hidden md:flex flex-1 flex-col items-center justify-center bg-[#a9c0a6] bg-opacity-20">
          <div className="text-center">
            <h2 className="text-2xl font-semibold text-gray-700 mb-2">Welcome to LINE Clone</h2>
            <p className="text-gray-500">Select a chat to start messaging</p>
          </div>
        </div>
      )}

      {incomingCall && callerUser && currentUser && (
        <CallModal
          isOpen={true}
          onClose={() => setIncomingCall(null)}
          targetUser={callerUser}
          currentUser={currentUser}
          callType={incomingCall.type}
          chatId={incomingCall.id}
        />
      )}
    </div>
  );
}
