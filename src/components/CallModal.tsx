import React, { useEffect, useRef, useState } from 'react';
import { doc, setDoc, onSnapshot, updateDoc, collection, addDoc, getDoc, deleteDoc } from 'firebase/firestore';
import { db } from '../firebase';
import { User } from '../types';
import { Phone, PhoneOff, Video, VideoOff, Mic, MicOff } from 'lucide-react';

interface CallModalProps {
  isOpen: boolean;
  onClose: () => void;
  targetUser: User;
  currentUser: { uid: string; displayName: string | null };
  callType: 'audio' | 'video';
  chatId: string;
}

const servers = {
  iceServers: [
    {
      urls: ['stun:stun1.l.google.com:19302', 'stun:stun2.l.google.com:19302'],
    },
  ],
  iceCandidatePoolSize: 10,
};

export default function CallModal({ isOpen, onClose, targetUser, currentUser, callType, chatId }: CallModalProps) {
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [isMuted, setIsMuted] = useState(false);
  const [isVideoOff, setIsVideoOff] = useState(callType === 'audio');
  const [callStatus, setCallStatus] = useState<'calling' | 'ringing' | 'connected' | 'ended'>('calling');
  const [isReceiving, setIsReceiving] = useState(false);
  const [callData, setCallData] = useState<any>(null);

  const localVideoRef = useRef<HTMLVideoElement>(null);
  const remoteVideoRef = useRef<HTMLVideoElement>(null);
  const pc = useRef<RTCPeerConnection | null>(null);

  const callDocRef = doc(db, 'calls', chatId);

  useEffect(() => {
    if (!isOpen) return;

    const checkCall = async () => {
      const callDocSnap = await getDoc(callDocRef);
      
      if (!callDocSnap.exists() || callDocSnap.data().status === 'ended') {
        // We are the caller
        await startLocalMedia();
        await setupCaller();
      } else if (callDocSnap.data().receiverId === currentUser.uid) {
        // We are the receiver, wait for user to answer
        setIsReceiving(true);
        setCallData(callDocSnap.data());
        setCallStatus('ringing');
        
        // Listen for caller hanging up before we answer
        const unsubscribe = onSnapshot(callDocRef, (snapshot) => {
          if (snapshot.data()?.status === 'ended') {
            handleHangup();
          }
        });
        return unsubscribe;
      }
    };

    const unsubPromise = checkCall();

    return () => {
      localStream?.getTracks().forEach(track => track.stop());
      pc.current?.close();
      unsubPromise.then(unsub => unsub && unsub());
    };
  }, [isOpen]);

  const startLocalMedia = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: callType === 'video',
        audio: true,
      });
      setLocalStream(stream);
      if (localVideoRef.current) {
        localVideoRef.current.srcObject = stream;
      }

      pc.current = new RTCPeerConnection(servers);

      stream.getTracks().forEach((track) => {
        pc.current?.addTrack(track, stream);
      });

      pc.current.ontrack = (event) => {
        const remoteStream = new MediaStream();
        event.streams[0].getTracks().forEach((track) => {
          remoteStream.addTrack(track);
        });
        setRemoteStream(remoteStream);
        if (remoteVideoRef.current) {
          remoteVideoRef.current.srcObject = remoteStream;
        }
        setCallStatus('connected');
      };
    } catch (err) {
      console.error("Error accessing media devices.", err);
      handleHangup();
    }
  };

  const handleAnswer = async () => {
    setIsReceiving(false);
    await startLocalMedia();
    await setupReceiver(callData);
  };

  const setupCaller = async () => {
    if (!pc.current) return;

    const offerCandidates = collection(callDocRef, 'offerCandidates');
    const answerCandidates = collection(callDocRef, 'answerCandidates');

    pc.current.onicecandidate = (event) => {
      if (event.candidate) {
        addDoc(offerCandidates, event.candidate.toJSON());
      }
    };

    const offerDescription = await pc.current.createOffer();
    await pc.current.setLocalDescription(offerDescription);

    const offer = {
      sdp: offerDescription.sdp,
      type: offerDescription.type,
    };

    await setDoc(callDocRef, {
      offer,
      callerId: currentUser.uid,
      receiverId: targetUser.uid,
      type: callType,
      status: 'calling',
    });

    onSnapshot(callDocRef, (snapshot) => {
      const data = snapshot.data();
      if (!pc.current?.currentRemoteDescription && data?.answer) {
        const answerDescription = new RTCSessionDescription(data.answer);
        pc.current?.setRemoteDescription(answerDescription);
      }
      if (data?.status === 'ended') {
        handleHangup();
      }
    });

    onSnapshot(answerCandidates, (snapshot) => {
      snapshot.docChanges().forEach((change) => {
        if (change.type === 'added') {
          const candidate = new RTCIceCandidate(change.doc.data());
          pc.current?.addIceCandidate(candidate);
        }
      });
    });
  };

  const setupReceiver = async (callData: any) => {
    if (!pc.current) return;

    const offerCandidates = collection(callDocRef, 'offerCandidates');
    const answerCandidates = collection(callDocRef, 'answerCandidates');

    pc.current.onicecandidate = (event) => {
      if (event.candidate) {
        addDoc(answerCandidates, event.candidate.toJSON());
      }
    };

    const offerDescription = callData.offer;
    await pc.current.setRemoteDescription(new RTCSessionDescription(offerDescription));

    const answerDescription = await pc.current.createAnswer();
    await pc.current.setLocalDescription(answerDescription);

    const answer = {
      type: answerDescription.type,
      sdp: answerDescription.sdp,
    };

    await updateDoc(callDocRef, { answer, status: 'connected' });

    onSnapshot(offerCandidates, (snapshot) => {
      snapshot.docChanges().forEach((change) => {
        if (change.type === 'added') {
          const candidate = new RTCIceCandidate(change.doc.data());
          pc.current?.addIceCandidate(candidate);
        }
      });
    });

    onSnapshot(callDocRef, (snapshot) => {
      if (snapshot.data()?.status === 'ended') {
        handleHangup();
      }
    });
  };

  const handleHangup = async () => {
    if (localStream) {
      localStream.getTracks().forEach(track => track.stop());
    }
    if (pc.current) {
      pc.current.close();
    }
    
    try {
      await updateDoc(callDocRef, { status: 'ended' });
    } catch (e) {
      // Ignore if doc doesn't exist
    }
    
    onClose();
  };

  const toggleMute = () => {
    if (localStream) {
      localStream.getAudioTracks()[0].enabled = isMuted;
      setIsMuted(!isMuted);
    }
  };

  const toggleVideo = () => {
    if (localStream && callType === 'video') {
      localStream.getVideoTracks()[0].enabled = isVideoOff;
      setIsVideoOff(!isVideoOff);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 bg-black/90 z-50 flex flex-col items-center justify-center">
      <div className="absolute top-8 text-center text-white">
        <h2 className="text-2xl font-semibold mb-2">{targetUser.displayName}</h2>
        <p className="text-gray-400 capitalize">{callStatus}...</p>
      </div>

      <div className="relative w-full max-w-4xl aspect-video bg-gray-900 rounded-2xl overflow-hidden shadow-2xl">
        {/* Remote Video */}
        {callType === 'video' ? (
          <video
            ref={remoteVideoRef}
            autoPlay
            playsInline
            className="w-full h-full object-cover"
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center">
            <div className="w-32 h-32 bg-gray-800 rounded-full flex items-center justify-center">
              <span className="text-5xl text-white">{targetUser.displayName?.charAt(0) || '?'}</span>
            </div>
          </div>
        )}

        {/* Local Video (PiP) */}
        {callType === 'video' && (
          <div className="absolute bottom-4 right-4 w-48 aspect-video bg-gray-800 rounded-xl overflow-hidden border-2 border-gray-700 shadow-lg">
            <video
              ref={localVideoRef}
              autoPlay
              playsInline
              muted
              className="w-full h-full object-cover"
            />
          </div>
        )}
      </div>

      {/* Controls */}
      <div className="absolute bottom-12 flex items-center gap-6">
        {isReceiving ? (
          <>
            <button
              onClick={handleAnswer}
              className="p-4 rounded-full bg-green-500 text-white hover:bg-green-600 transition-colors"
            >
              <Phone className="w-8 h-8" />
            </button>
            <button
              onClick={handleHangup}
              className="p-4 rounded-full bg-red-500 text-white hover:bg-red-600 transition-colors"
            >
              <PhoneOff className="w-8 h-8" />
            </button>
          </>
        ) : (
          <>
            <button
              onClick={toggleMute}
              className={`p-4 rounded-full transition-colors ${isMuted ? 'bg-red-500 text-white' : 'bg-gray-700 text-white hover:bg-gray-600'}`}
            >
              {isMuted ? <MicOff className="w-6 h-6" /> : <Mic className="w-6 h-6" />}
            </button>
            
            {callType === 'video' && (
              <button
                onClick={toggleVideo}
                className={`p-4 rounded-full transition-colors ${isVideoOff ? 'bg-red-500 text-white' : 'bg-gray-700 text-white hover:bg-gray-600'}`}
              >
                {isVideoOff ? <VideoOff className="w-6 h-6" /> : <Video className="w-6 h-6" />}
              </button>
            )}

            <button
              onClick={handleHangup}
              className="p-4 rounded-full bg-red-500 text-white hover:bg-red-600 transition-colors"
            >
              <PhoneOff className="w-8 h-8" />
            </button>
          </>
        )}
      </div>
    </div>
  );
}
