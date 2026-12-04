import { Metadata } from "next";
import Breadcrumbs from "@/components/seo/Breadcrumbs";

export const metadata: Metadata = {
  title: "Terms & Conditions | Dr. Pratima Agale Homeopathy",
  description: "Terms and conditions for Dr. Pratima Agale Homeopathy Clinic in Kalyan. Information about appointments, consultations, payments, and patient responsibilities.",
  alternates: {
    canonical: "https://www.pratimaagale.in/terms",
  },
};

export default function TermsPage() {
  return (
    <div className="min-h-screen pt-24">
      <Breadcrumbs />
      <div className="max-w-4xl mx-auto px-4 py-12">
        <h1 className="text-4xl font-bold text-sage-900 mb-8">Terms & Conditions</h1>
        
        <div className="prose prose-lg max-w-none">
          <p className="text-sage-600 mb-6">
            Last updated: {new Date().toLocaleDateString('en-IN', { year: 'numeric', month: 'long', day: 'numeric' })}
          </p>

          <section className="mb-8">
            <h2 className="text-2xl font-semibold text-sage-800 mb-4">1. Introduction</h2>
            <p className="text-sage-700 mb-4">
              Welcome to Dr. Pratima Agale Homeopathy Clinic. By using our website, booking appointments, or availing our services, you agree to these terms and conditions. Please read them carefully.
            </p>
          </section>

          <section className="mb-8">
            <h2 className="text-2xl font-semibold text-sage-800 mb-4">2. Medical Disclaimer</h2>
            <p className="text-sage-700 mb-4">
              The information provided on this website is for educational purposes only and is not intended as a substitute for professional medical advice, diagnosis, or treatment. Always seek the advice of your physician or other qualified health provider with any questions you may have regarding a medical condition.
            </p>
            <p className="text-sage-700">
              Homeopathic treatment may not be suitable for all conditions. In case of medical emergencies, please visit the nearest hospital or emergency services immediately.
            </p>
          </section>

          <section className="mb-8">
            <h2 className="text-2xl font-semibold text-sage-800 mb-4">3. Appointments &amp; Online Consultations</h2>
            <ul className="list-disc pl-6 text-sage-700 space-y-2">
              <li>Consultations are conducted online and can be booked through our website or via phone at +91 93598 75511</li>
              <li>For online consultations, patients must ensure a stable internet connection and join at the scheduled IST slot</li>
              <li>Cancellations or rescheduling requests should be submitted at least 24 hours prior to the appointment</li>
              <li>Appointment requests remain subject to clinic review and slot availability</li>
            </ul>
          </section>

          <section className="mb-8">
            <h2 className="text-2xl font-semibold text-sage-800 mb-4">4. Payment Terms</h2>
            <ul className="list-disc pl-6 text-sage-700 space-y-2">
              <li>Applicable consultation fees are communicated prior to or at the time of consultation confirmation</li>
              <li>Supported digital payment methods (such as UPI, card payments, or online bank transfers) are shared by the clinic</li>
              <li>Medicine costs are separate from consultation fees</li>
              <li>All prices are in Indian Rupees (INR) and inclusive of applicable taxes</li>
              <li>Refunds are governed by our Refund Policy</li>
            </ul>
          </section>

          <section className="mb-8">
            <h2 className="text-2xl font-semibold text-sage-800 mb-4">5. Patient Responsibilities</h2>
            <ul className="list-disc pl-6 text-sage-700 space-y-2">
              <li>Provide accurate and complete medical history</li>
              <li>Follow the prescribed treatment plan as directed</li>
              <li>Inform the doctor about any changes in symptoms or new medications</li>
              <li>Attend follow-up appointments as recommended</li>
              <li>Maintain confidentiality of your medical records</li>
            </ul>
          </section>

          <section className="mb-8">
            <h2 className="text-2xl font-semibold text-sage-800 mb-4">6. Privacy & Data Protection</h2>
            <p className="text-sage-700 mb-4">
              Your personal and medical information is handled in accordance with our Privacy Policy. We maintain strict confidentiality of all patient records and do not share your information with third parties without your consent, except as required by law.
            </p>
          </section>

          <section className="mb-8">
            <h2 className="text-2xl font-semibold text-sage-800 mb-4">7. Intellectual Property</h2>
            <p className="text-sage-700 mb-4">
              All content on this website, including text, images, logos, and design, is the property of Dr. Pratima Agale Homeopathy Clinic and is protected by copyright laws. Unauthorized use, reproduction, or distribution is prohibited.
            </p>
          </section>

          <section className="mb-8">
            <h2 className="text-2xl font-semibold text-sage-800 mb-4">8. Limitation of Liability</h2>
            <p className="text-sage-700 mb-4">
              Dr. Pratima Agale Homeopathy Clinic shall not be liable for any indirect, incidental, special, or consequential damages arising from the use of our services or website. Our liability is limited to the consultation fee paid by the patient.
            </p>
          </section>

          <section className="mb-8">
            <h2 className="text-2xl font-semibold text-sage-800 mb-4">9. Service Suspension and Termination</h2>
            <p className="text-sage-700 mb-4">
              We reserve the right to suspend or terminate access to your account or our online services if you violate these terms, provide fraudulent booking information, misuse clinic communication channels, or engage in abusive behavior toward clinic staff. You may stop using our services and request account deletion at any time in accordance with our Privacy Policy.
            </p>
          </section>

          <section className="mb-8">
            <h2 className="text-2xl font-semibold text-sage-800 mb-4">10. Changes to Terms</h2>
            <p className="text-sage-700">
              We reserve the right to modify these terms and conditions at any time. Changes will be posted on this page with an updated revision date. Your continued use of our services constitutes acceptance of any changes.
            </p>
          </section>

          <section className="mb-8">
            <h2 className="text-2xl font-semibold text-sage-800 mb-4">11. Contact Information</h2>
            <p className="text-sage-700 mb-2">
              For any questions regarding these terms and conditions, please contact us:
            </p>
            <ul className="list-none text-sage-700 space-y-1">
              <li><strong>Email:</strong> info@pratimaagale.in</li>
              <li><strong>Phone:</strong> +91 93598 75511</li>
              <li><strong>Address:</strong> Yogidham, Phase 3, Kalyan, Maharashtra 421301</li>
            </ul>
          </section>
        </div>
      </div>
    </div>
  );
}
