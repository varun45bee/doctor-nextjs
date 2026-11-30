"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from "react";
import {
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  updateProfile,
  signOut as firebaseSignOut,
  type User,
} from "firebase/auth";
import { useRouter } from "next/navigation";
import { auth } from "@/lib/firebase";
import { isDoctorEmail } from "@/lib/firestore/doctors";
import {
  getPatientProfile,
  initializePatientProfileIfNew,
} from "@/lib/services/patient-profile";
import type { UserProfile, UserRole } from "@/lib/types/patient";
import { getAuthErrorMessage } from "@/lib/auth-errors";
import LoginModal from "@/components/LoginModal";

type AuthContextType = {
  user: User | null;
  userProfile: UserProfile | null;
  loading: boolean;
  profileLoading: boolean;
  isDoctor: boolean;
  role: UserRole | null;
  accessDenied: boolean;
  authError: string | null;
  isLoginModalOpen: boolean;
  openLoginModal: (preferredRedirect?: string, initialMode?: "signin" | "signup") => void;
  closeLoginModal: () => void;
  signInWithGoogle: (preferredRedirect?: string) => Promise<boolean>;
  signInWithEmail: (
    email: string,
    password: string,
    preferredRedirect?: string
  ) => Promise<boolean>;
  signUpWithEmail: (
    fullName: string,
    email: string,
    password: string,
    preferredRedirect?: string
  ) => Promise<boolean>;
  sendPasswordReset: (email: string) => Promise<boolean>;
  signOut: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  clearAccessDenied: () => void;
  clearAuthError: () => void;
};

const AuthContext = createContext<AuthContextType | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [profileLoading, setProfileLoading] = useState(false);
  const [isDoctor, setIsDoctor] = useState(false);
  const [role, setRole] = useState<UserRole | null>(null);
  const [accessDenied, setAccessDenied] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  // Login Modal State
  const [isLoginModalOpen, setIsLoginModalOpen] = useState(false);
  const [loginRedirectUrl, setLoginRedirectUrl] = useState<string | null>(null);
  const [loginInitialMode, setLoginInitialMode] = useState<"signin" | "signup">("signin");

  const openLoginModal = useCallback((preferredRedirect?: string, initialMode?: "signin" | "signup") => {
    setLoginRedirectUrl(preferredRedirect || "/patient/profile");
    setLoginInitialMode(initialMode || "signin");
    setIsLoginModalOpen(true);
  }, []);

  const closeLoginModal = useCallback(() => {
    setIsLoginModalOpen(false);
    setLoginRedirectUrl(null);
  }, []);

  const fetchProfileForUser = useCallback(
    async (firebaseUser: User, doctorStatus: boolean) => {
      setProfileLoading(true);
      try {
        if (doctorStatus) {
          setRole("doctor");
          const profile = await getPatientProfile(firebaseUser.uid);
          setUserProfile(profile);
        } else {
          setRole("patient");
          const profile = await initializePatientProfileIfNew({
            uid: firebaseUser.uid,
            email: firebaseUser.email,
            displayName: firebaseUser.displayName,
            photoURL: firebaseUser.photoURL ?? null,
            emailVerified: firebaseUser.emailVerified,
          });
          setUserProfile(profile);
        }
      } catch (err) {
        console.error("Failed to load user profile:", err);
      } finally {
        setProfileLoading(false);
      }
    },
    []
  );

  const refreshProfile = useCallback(async () => {
    if (!user) return;
    try {
      const profile = await getPatientProfile(user.uid);
      if (profile) {
        setUserProfile(profile);
      }
    } catch (err) {
      console.error("Failed to refresh profile:", err);
    }
  }, [user]);

  // Firebase auth state subscription (single source of truth)
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      if (firebaseUser) {
        setUser(firebaseUser);
        const doctorStatus = firebaseUser.email
          ? await isDoctorEmail(firebaseUser.email)
          : false;
        setIsDoctor(doctorStatus);
        await fetchProfileForUser(firebaseUser, doctorStatus);
      } else {
        setIsDoctor(false);
        setUserProfile(null);
        setRole(null);
        setUser(null);
      }
      setLoading(false);
    });

    return unsubscribe;
  }, [fetchProfileForUser]);

  // Google Sign In
  const signInWithGoogle = useCallback(
    async (preferredRedirect?: string): Promise<boolean> => {
      setAccessDenied(false);
      setAuthError(null);
      const provider = new GoogleAuthProvider();
      provider.setCustomParameters({
        prompt: "select_account",
      });

      try {
        const result = await signInWithPopup(auth, provider);
        const email = result.user.email;

        if (!email) {
          setAccessDenied(true);
          await firebaseSignOut(auth);
          return false;
        }

        const allowedDoctor = await isDoctorEmail(email);

        if (allowedDoctor) {
          setIsDoctor(true);
          setRole("doctor");
          const docProfile = await getPatientProfile(result.user.uid);
          setUserProfile(docProfile);
          setIsLoginModalOpen(false);
          router.push(preferredRedirect || "/doctor");
          return true;
        } else {
          setIsDoctor(false);
          setRole("patient");
          const profile = await initializePatientProfileIfNew({
            uid: result.user.uid,
            email: result.user.email,
            displayName: result.user.displayName,
            photoURL: result.user.photoURL || null,
            provider: "google.com",
            emailVerified: result.user.emailVerified,
          });
          setUserProfile(profile);
          setIsLoginModalOpen(false);
          router.push(preferredRedirect || "/patient/profile");
          return true;
        }
      } catch (err) {
        console.error("Google sign-in error:", err);
        setAuthError(getAuthErrorMessage(err));
        return false;
      }
    },
    [router]
  );

  // Email & Password Sign In
  const signInWithEmail = useCallback(
    async (
      email: string,
      password: string,
      preferredRedirect?: string
    ): Promise<boolean> => {
      setAccessDenied(false);
      setAuthError(null);

      try {
        const cleanEmail = email.trim().toLowerCase();
        const result = await signInWithEmailAndPassword(auth, cleanEmail, password);
        const userEmail = result.user.email?.toLowerCase();
        const allowedDoctor = userEmail ? await isDoctorEmail(userEmail) : false;

        if (allowedDoctor) {
          setIsDoctor(true);
          setRole("doctor");
          const docProfile = await getPatientProfile(result.user.uid);
          setUserProfile(docProfile);
          setIsLoginModalOpen(false);
          router.push(preferredRedirect || "/doctor");
          return true;
        } else {
          setIsDoctor(false);
          setRole("patient");
          const profile = await initializePatientProfileIfNew({
            uid: result.user.uid,
            email: result.user.email,
            displayName: result.user.displayName,
            photoURL: result.user.photoURL || null,
            provider: "password",
            emailVerified: result.user.emailVerified,
          });
          setUserProfile(profile);
          setIsLoginModalOpen(false);
          router.push(preferredRedirect || "/patient/profile");
          return true;
        }
      } catch (err: unknown) {
        console.error("Email sign-in error:", err);
        setAuthError(getAuthErrorMessage(err));
        return false;
      }
    },
    [router]
  );

  // Email & Password Sign Up
  const signUpWithEmail = useCallback(
    async (
      fullName: string,
      email: string,
      password: string,
      preferredRedirect?: string
    ): Promise<boolean> => {
      setAccessDenied(false);
      setAuthError(null);

      try {
        const cleanEmail = email.trim().toLowerCase();
        const cleanName = fullName.trim() || "Patient";
        const result = await createUserWithEmailAndPassword(auth, cleanEmail, password);

        try {
          await updateProfile(result.user, { displayName: cleanName });
        } catch (upErr) {
          console.warn("Could not set displayName on user:", upErr);
        }

        setIsDoctor(false);
        setRole("patient");
        const profile = await initializePatientProfileIfNew({
          uid: result.user.uid,
          email: result.user.email,
          displayName: cleanName,
          photoURL: null,
          provider: "password",
          emailVerified: result.user.emailVerified,
        });
        setUserProfile(profile);
        setIsLoginModalOpen(false);
        router.push(preferredRedirect || "/patient/profile");
        return true;
      } catch (err: unknown) {
        console.error("Email sign-up error:", err);
        setAuthError(getAuthErrorMessage(err));
        return false;
      }
    },
    [router]
  );

  // Send Password Reset Email
  const sendPasswordReset = useCallback(
    async (email: string): Promise<boolean> => {
      setAuthError(null);
      try {
        await sendPasswordResetEmail(auth, email.trim().toLowerCase());
        return true;
      } catch (err) {
        console.error("Password reset error:", err);
        setAuthError(getAuthErrorMessage(err));
        return false;
      }
    },
    []
  );

  const signOut = useCallback(async () => {
    try {
      await firebaseSignOut(auth);
    } catch (e) {
      console.warn("Firebase sign out error:", e);
    }
    setUser(null);
    setUserProfile(null);
    setIsDoctor(false);
    setRole(null);
    setAccessDenied(false);
    router.push("/");
  }, [router]);

  const clearAccessDenied = useCallback(() => {
    setAccessDenied(false);
  }, []);

  const clearAuthError = useCallback(() => {
    setAuthError(null);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        userProfile,
        loading,
        profileLoading,
        isDoctor,
        role,
        accessDenied,
        authError,
        isLoginModalOpen,
        openLoginModal,
        closeLoginModal,
        signInWithGoogle,
        signInWithEmail,
        signUpWithEmail,
        sendPasswordReset,
        signOut,
        refreshProfile,
        clearAccessDenied,
        clearAuthError,
      }}
    >
      {children}
      {/* Global Login Popup available across all pages */}
      <LoginModal
        isOpen={isLoginModalOpen}
        onClose={closeLoginModal}
        redirectUrl={loginRedirectUrl}
        initialMode={loginInitialMode}
      />
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used within AuthProvider");
  }
  return ctx;
}
