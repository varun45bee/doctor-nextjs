"use client";

import { useState } from "react";
import Link from "next/link";
import { MapPin, Phone, Mail, Clock, Send, CheckCircle } from "lucide-react";
import { useLanguage } from "@/lib/language-context";
import { auth } from "@/lib/firebase";

export default function ContactPage() {
  const { t } = useLanguage();

  const [form, setForm] = useState({
    name: "",
    phone: "",
    email: "",
    condition: "",
    date: "",
    time: "",
    message: "",
    lang: "en",
  });

  const [submitted, setSubmitted] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const conditions = [
    "PCOD / PCOS",
    "Thyroid Disorder",
    "Menopause",
    "Child Immunity",
    "ADHD / Behavioral",
    "Allergies",
    "Arthritis",
    "Migraines",
    "Skin Disorders",
    "Digestive Issues",
    "Anxiety / Stress",
    "Other",
  ];

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();

    setLoading(true);
    setError("");

    const email = form.email.trim();
    if (!email) {
      setError("Email is required.");
      setLoading(false);
      return;
    }

    try {
      const payload = { ...form, email };

      // 1. Route booking through secure server API (atomic slot lock + notifications)
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };
      if (auth.currentUser) {
        try {
          const idToken = await auth.currentUser.getIdToken();
          headers["Authorization"] = `Bearer ${idToken}`;
        } catch {
          // Proceed as guest booking
        }
      }

      const bookingRes = await fetch("/api/appointments", {
        method: "POST",
        headers,
        body: JSON.stringify({
          patientName: form.name,
          patientEmail: email,
          patientPhone: form.phone,
          appointmentDate: form.date,
          appointmentTime: form.time,
          consultationType: "online",
          condition: form.condition,
          message: form.message,
          lang: form.lang,
          doctorId: "default_doctor",
        }),
      });

      const bookingData = await bookingRes.json().catch(() => ({}));
      if (!bookingRes.ok || !bookingData.success) {
        throw new Error(bookingData.error || "Failed to book appointment.");
      }

      // 2. Send Email via Formspree (non-blocking if clinic notifications already dispatched)
      await fetch("https://formspree.io/f/xjgenbzw", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
      }).catch((formErr) => {
        console.warn("Formspree backup notification failed:", formErr);
      });

      // 3. Format WhatsApp message
      const whatsappMsg = `*New Appointment Request*%0A*Name:* ${form.name}%0A*Phone:* ${form.phone}%0A*Condition:* ${form.condition}%0A*Date:* ${form.date}%0A*Time:* ${form.time}%0A*Message:* ${form.message}`;
      const whatsappUrl = `https://wa.me/917045532232?text=${whatsappMsg}`;

      setSubmitted(true);
      window.scrollTo({ top: 0, behavior: "smooth" });

      // Automatically redirect to WhatsApp after 2 seconds to confirm
      setTimeout(() => {
        window.open(whatsappUrl, "_blank");
      }, 2000);

    } catch (err: any) {
      console.error("Submission error:", err);
      setError(err.message || "Something went wrong. Please try again.");
    }

    setLoading(false);
  };

  return (
    <div className="pt-24">

      {/* Hero Section */}
      <section
        className="py-16 px-6 text-center"
        style={{
          background: "linear-gradient(135deg, var(--bg-surface-alt), var(--bg-base))",
        }}
      >
        <div className="max-w-2xl mx-auto">
          <h1
            className="font-serif mb-4"
            style={{
              fontFamily: "'Cormorant Garamond', serif",
              fontSize: "clamp(2.5rem, 5vw, 3.5rem)",
              color: "var(--text-primary)",
            }}
          >
            {t.contact.title}
            <span className="block italic text-sage-500">
              {t.contact.subtitle}
            </span>
          </h1>

          <p style={{ color: "var(--text-secondary)" }}>{t.contact.desc}</p>
        </div>
      </section>

      {/* Main Section */}
      <section className="py-16 px-6">
        <div className="max-w-6xl mx-auto grid lg:grid-cols-5 gap-10">

          {/* LEFT COLUMN */}
          <div className="lg:col-span-2 space-y-6">

            {/* Clinic Details */}
            <div
              className="rounded-2xl p-7 border"
              style={{ backgroundColor: "var(--bg-surface-alt)", borderColor: "var(--border-color)" }}
            >
              <h2
                className="font-serif text-2xl mb-6"
                style={{
                  fontFamily: "'Cormorant Garamond', serif",
                  color: "var(--text-primary)",
                }}
              >
                {t.contact.clinicDetails}
              </h2>

              {[
                {
                  icon: MapPin,
                  label: "Consultation Format",
                  value:
                    "100% Online Global Video Clinic\nDoorstep Medicine Delivery Worldwide",
                  href: "#",
                },
                {
                  icon: Phone,
                  label: t.contact.phoneLabel,
                  value: "+91 93598 75511",
                  href: "tel:+919359875511",
                },
                {
                  icon: Mail,
                  label: t.contact.emailLabel,
                  value: "info@pratimaagale.in",
                  href: "mailto:info@pratimaagale.in",
                },
              ].map((item) => (
                <div
                  key={item.label}
                  className="flex items-start gap-4 mb-5"
                >
                  <div className="w-10 h-10 rounded-xl bg-sage-100 flex items-center justify-center">
                    <item.icon className="w-5 h-5 text-sage-600" />
                  </div>

                  <div>
                    <div className="text-xs text-sage-500 mb-1">
                      {item.label}
                    </div>

                    <a
                      href={item.href}
                      className="font-medium text-sm hover:text-sage-600 whitespace-pre-line"
                      style={{ color: "var(--text-primary)" }}
                    >
                      {item.value}
                    </a>
                  </div>
                </div>
              ))}

              {/* Hours */}
              <div className="flex items-start gap-4 mt-2">
                <div className="w-10 h-10 rounded-xl bg-sage-100 flex items-center justify-center">
                  <Clock className="w-5 h-5 text-sage-600" />
                </div>

                <div>
                  <div className="text-xs text-sage-500 mb-1">
                    {t.contact.hours}
                  </div>

                  <div className="text-sm space-y-1" style={{ color: "var(--text-primary)" }}>
                    <div>{t.contact.monFri}</div>
                    <div>{t.contact.sat}</div>
                    <div className="text-sage-400">
                      {t.contact.sun}
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Online Consult */}
            <div className="rounded-2xl p-6 bg-sage-500 text-white">
              <div className="text-2xl mb-3">💻</div>
              <h3 className="font-semibold mb-2">
                {t.contact.online}
              </h3>

              <p className="text-sage-100 text-sm">
                {t.contact.onlineDesc}
              </p>
            </div>

          </div>

          {/* RIGHT COLUMN FORM */}
          <div className="lg:col-span-3">

            <div
              className="rounded-2xl border shadow-sm p-8"
              style={{ backgroundColor: "var(--bg-surface)", borderColor: "var(--border-color)" }}
            >

              {submitted ? (
                <div className="text-center py-16">

                  <div className="w-20 h-20 rounded-full bg-green-50 flex items-center justify-center mx-auto mb-6">
                    <CheckCircle className="w-10 h-10 text-green-500" />
                  </div>

                  <h3 className="font-serif text-2xl mb-3">
                    {t.contact.successTitle}
                  </h3>

                  <p className="text-sage-600">
                    {t.contact.successDesc}
                  </p>

                  <p className="text-sage-500 text-sm mt-3 mb-4">
                    You will receive an email when confirmed. Check
                    status anytime with your phone number.
                  </p>

                  <Link
                    href="/check-appointment"
                    className="inline-block text-sage-600 text-sm underline mb-4"
                  >
                    Check appointment status
                  </Link>

                  <br />
                  <button
                    onClick={() => {
                      setSubmitted(false);
                      setForm({
                        name: "",
                        phone: "",
                        email: "",
                        condition: "",
                        date: "",
                        time: "",
                        message: "",
                        lang: "en",
                      });
                    }}
                    className="mt-2 text-sage-500 text-sm underline"
                  >
                    Send another message
                  </button>

                </div>
              ) : (
                <>
                  <h2 className="font-serif text-2xl mb-6">
                    {t.contact.formTitle}
                  </h2>

                  <form onSubmit={handleSubmit} className="space-y-5">

                    {/* Name */}
                    <input
                      required
                      type="text"
                      placeholder="Your Name"
                      value={form.name}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          name: e.target.value,
                        })
                      }
                      className="w-full px-4 py-3 border rounded-xl"
                    />

                    {/* Phone */}
                    <input
                      required
                      type="tel"
                      placeholder="+91 XXXXX XXXXX"
                      value={form.phone}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          phone: e.target.value,
                        })
                      }
                      className="w-full px-4 py-3 border rounded-xl"
                    />

                    {/* Email */}
                    <input
                      required
                      type="email"
                      placeholder="Email *"
                      value={form.email}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          email: e.target.value,
                        })
                      }
                      className="w-full px-4 py-3 border rounded-xl"
                    />

                    {/* Condition */}
                    <select
                      required
                      value={form.condition}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          condition: e.target.value,
                        })
                      }
                      className="w-full px-4 py-3 border rounded-xl"
                    >
                      <option value="">
                        Select Condition
                      </option>

                      {conditions.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>

                    {/* Date */}
                    <input
                      type="date"
                      required
                      value={form.date}
                      min={
                        new Date()
                          .toISOString()
                          .split("T")[0]
                      }
                      onChange={(e) =>
                        setForm({
                          ...form,
                          date: e.target.value,
                        })
                      }
                      className="w-full px-4 py-3 border rounded-xl"
                    />

                    {/* Time */}
                    <input
                      type="time"
                      required
                      value={form.time}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          time: e.target.value,
                        })
                      }
                      className="w-full px-4 py-3 border rounded-xl"
                    />

                    {/* Message */}
                    <textarea
                      rows={4}
                      placeholder="Additional message"
                      value={form.message}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          message: e.target.value,
                        })
                      }
                      className="w-full px-4 py-3 border rounded-xl"
                    />

                    {error && (
                      <p className="text-red-500 text-sm text-center">
                        {error}
                      </p>
                    )}

                    {/* Submit */}
                    <button
                      type="submit"
                      disabled={loading}
                      className="w-full bg-sage-500 text-white py-4 rounded-xl flex items-center justify-center gap-2"
                    >
                      {loading ? (
                        "Sending..."
                      ) : (
                        <>
                          <Send className="w-4 h-4" />
                          {t.contact.submit}
                        </>
                      )}
                    </button>

                  </form>
                </>
              )}

            </div>

          </div>
        </div>
      </section>

      {/* Global Telehealth Coverage Banner */}
      <section className="pb-20 px-6">
        <div className="max-w-6xl mx-auto rounded-3xl p-8 sm:p-12 shadow-xl border border-sage-100 dark:border-emerald-950/80 bg-gradient-to-br from-[#f4f7f4] to-[#e8f1ec] dark:from-[#121c15] dark:to-[#0f1711] text-center space-y-4">
          <div className="w-14 h-14 rounded-full bg-[#184433] text-white flex items-center justify-center mx-auto shadow-md">
            <span className="text-2xl">🌐</span>
          </div>
          <h3
            className="font-serif text-2xl sm:text-3xl font-bold text-[var(--text-primary)]"
            style={{ fontFamily: "'Cormorant Garamond', serif" }}
          >
            Serving Patients Across India &amp; Worldwide
          </h3>
          <p className="max-w-2xl mx-auto text-sm sm:text-base text-[var(--text-secondary)] leading-relaxed">
            Dr. Pratima Agale Homeopathy operates exclusively as a digital telehealth clinic. No matter where you reside, you can book an individualized online video consultation and have authentic, customized remedies delivered directly to your doorstep.
          </p>
          <div className="pt-2 flex flex-wrap items-center justify-center gap-6 text-xs sm:text-sm font-medium text-emerald-900 dark:text-emerald-300">
            <span className="flex items-center gap-2">✓ HD Video Consultations</span>
            <span className="flex items-center gap-2">✓ Tracked Medicine Courier</span>
            <span className="flex items-center gap-2">✓ Digital Follow-up Support</span>
          </div>
        </div>
      </section>
    </div>
  );
}
