import React from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import Patient from "./pages/Patient.jsx";
import Caregiver from "./pages/Caregiver.jsx";
import "./styles.css";

createRoot(document.getElementById("root")).render(
  <BrowserRouter>
    <Routes>
      <Route path="/" element={<Navigate to="/patient" replace />} />
      <Route path="/patient" element={<Patient />} />
      <Route path="/caregiver" element={<Caregiver />} />
      <Route path="*" element={<Navigate to="/patient" replace />} />
    </Routes>
  </BrowserRouter>
);
