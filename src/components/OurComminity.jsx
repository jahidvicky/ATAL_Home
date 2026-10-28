import { useState, useRef } from "react";
import API from "../API/Api";
import Swal from "sweetalert2";


const getUserId = () => {
    const raw = localStorage.getItem("user");
    if (!raw) return "";
    try {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") {
            return parsed._id || parsed.id || parsed.user?._id || "";
        }
        return String(parsed);
    } catch {
        return raw;
    }
};

const PROVINCE_NAME_TO_CODE = {
    "Ontario": "ON",
    "Alberta": "AB",
    "British Columbia": "BC",
    "Quebec": "QC",
    "Manitoba": "MB",
    "Saskatchewan": "SK",
    "Nova Scotia": "NS",
    "New Brunswick": "NB",
    "Newfoundland": "NL",
    "Prince Edward Island": "PE",
    "Northwest Territories": "NT",
    "Yukon": "YT",
    "Nunavut": "NU",
};

// First letter of a Canadian postal code maps to a province/territory
const FSA_TO_PROVINCE = {
    A: "NL",
    B: "NS",
    C: "PE",
    E: "NB",
    G: "QC",
    H: "QC",
    J: "QC",
    K: "ON",
    L: "ON",
    M: "ON",
    N: "ON",
    P: "ON",
    R: "MB",
    S: "SK",
    T: "AB",
    V: "BC",
    Y: "YT",
    // X is intentionally omitted:
    // it can represent Northwest Territories or Nunavut.
};

const getProvinceFromPostal = (postal = "") => {
    const letter = String(postal).trim().toUpperCase().charAt(0);
    return FSA_TO_PROVINCE[letter] || "";
};

const OurCommunity = () => {
    const fileInputRef = useRef(null);

    const [formData, setFormData] = useState({
        name: "",
        email: "",
        phone: "",
        street: "",
        city: "",
        postal: "",
        province: "",
        country: "Canada",
        frameType: "",
        frameQuantity: "",
        frameImages: [],
    });

    const [errors, setErrors] = useState({});

    /* ---------------- VALIDATION ---------------- */

    const validateField = (field, value) => {
        let error = "";

        if (field === "phone" && !/^\d{10}$/.test(value)) {
            error = "Phone number must be exactly 10 digits";
        }

        if (field === "postal") {
            const postalFormatOk = /^[A-Za-z]\d[A-Za-z][ ]?\d[A-Za-z]\d$/.test(value);

            if (!postalFormatOk) {
                error = "Postal code must be in A1A1A1 or A1A 1A1 format";
            } else {
                const postalProvince = getProvinceFromPostal(value);
                const selectedProvince = PROVINCE_NAME_TO_CODE[formData.province];

                if (
                    postalProvince &&
                    selectedProvince &&
                    postalProvince !== selectedProvince
                ) {
                    error = `This postal code belongs to ${postalProvince}, not ${formData.province}.`;
                }
            }
        }

        // Re-check postal whenever province changes, since the two depend on each other
        if (field === "province" && formData.postal) {
            const postalFormatOk = /^[A-Za-z]\d[A-Za-z][ ]?\d[A-Za-z]\d$/.test(formData.postal);
            if (postalFormatOk) {
                const postalProvince = getProvinceFromPostal(formData.postal);
                const selectedProvince = PROVINCE_NAME_TO_CODE[value];

                setErrors((prev) => ({
                    ...prev,
                    postal:
                        postalProvince && selectedProvince && postalProvince !== selectedProvince
                            ? `This postal code belongs to ${postalProvince}, not ${value}.`
                            : undefined,
                }));
            }
        }

        setErrors((prev) => ({ ...prev, [field]: error || undefined }));
    };


    const handleChange = async (field, value) => {
        if (field === "postal") {
            const postal = value.toUpperCase();
            const cleanPostal = postal.replace(/[\s-]/g, "");

            const provinceCode = getProvinceFromPostal(postal);

            const provinceName =
                Object.keys(PROVINCE_NAME_TO_CODE).find(
                    (name) => PROVINCE_NAME_TO_CODE[name] === provinceCode
                ) || "";

            setFormData((prev) => ({
                ...prev,
                postal,
                province: provinceName || prev.province,
                country: "Canada",
            }));

            validateField("postal", postal);

            // Look up city and province only when the postal code is complete.
            if (/^[A-Z]\d[A-Z]\d[A-Z]\d$/.test(cleanPostal)) {
                try {
                    const response = await API.get(
                        `/postal-code/${cleanPostal}`
                    );

                    if (response.data?.success) {
                        const result = response.data;

                        const province =
                            Object.keys(PROVINCE_NAME_TO_CODE).find(
                                (name) =>
                                    PROVINCE_NAME_TO_CODE[name] === result.province
                            ) || "";

                        setFormData((prev) => ({
                            ...prev,
                            city: result.city || prev.city,
                            province: province || prev.province,
                            country: result.country || "Canada",
                        }));
                    }
                } catch (error) {
                    console.error(
                        "Postal code lookup failed:",
                        error.response?.data?.message || error.message
                    );
                }
            }

            return;
        }

        setFormData((prev) => ({
            ...prev,
            [field]: value,
        }));

        validateField(field, value);
    };



    const handleFileChange = (e) => {
        let files = Array.from(e.target.files);
        if (files.length > 5) {
            files = files.slice(0, 5);
        }

        setFormData((prev) => ({ ...prev, frameImages: files }));
    };

    const validateForm = () => {
        const newErrors = {};

        if (!/^\d{10}$/.test(formData.phone)) {
            newErrors.phone = "Phone number must be exactly 10 digits";
        }

        const postalFormatOk = /^[A-Za-z]\d[A-Za-z][ ]?\d[A-Za-z]\d$/.test(
            formData.postal
        );

        if (!postalFormatOk) {
            newErrors.postal = "Postal code must be in A1A1A1 or A1A 1A1 format";
        } else if (formData.province) {
            const postalProvince = getProvinceFromPostal(formData.postal);
            const selectedProvince = PROVINCE_NAME_TO_CODE[formData.province];

            if (postalProvince && selectedProvince && postalProvince !== selectedProvince) {
                newErrors.postal = `This postal code belongs to ${postalProvince}, not ${formData.province}. Please check your postal code or province.`;
            }
        }

        setErrors(newErrors);
        return Object.keys(newErrors).length === 0;
    };

    /* ---------------- SUBMIT ---------------- */

    const handleSubmit = async (e) => {
        e.preventDefault();

        if (!validateForm()) return;

        const data = new FormData();

        data.append("name", formData.name);
        data.append("email", formData.email);
        data.append("phone", formData.phone);

        const fullAddress =
            `${formData.street}, ${formData.city}, ${formData.province}, ${formData.postal}, Canada`;

        data.append("address", fullAddress);

        // Address components separately for Loomis pickup
        data.append("street", formData.street);
        data.append("city", formData.city);
        data.append("province", formData.province);
        data.append("postal", formData.postal);

        data.append("frameType", formData.frameType);
        data.append("frameQuantity", formData.frameQuantity);

        const userId = getUserId();
        if (userId) {
            data.append("userId", userId);
        }

        formData.frameImages.forEach((file) => {
            data.append("frameImages", file);
        });

        try {
            await API.post("/donate-frame", data);

            Swal.fire({
                icon: "success",
                title: "Thank You!",
                text: "Your donation is received. We’ll arrange a free doorstep pickup.",
            });

            setFormData({
                name: "",
                email: "",
                phone: "",
                street: "",
                city: "",
                postal: "",
                province: "",
                country: "Canada",
                frameType: "",
                frameQuantity: "",
                frameImages: [],
            });

            setErrors({});

            if (fileInputRef.current) {
                fileInputRef.current.value = "";
            }

        } catch (err) {
            Swal.fire(
                "Submission Failed",
                err.response?.data?.message || "Something went wrong",
                "error"
            );
        }
    };

    /* ---------------- UI ---------------- */

    return (
        <div className="max-w-6xl mx-auto p-10">
            <div className="grid md:grid-cols-2 gap-12 items-start">
                {/* ================= LEFT CONTENT ================= */}
                <div className="space-y-6 mt-22">
                    <h1 className="text-4xl font-bold text-[#f00000]">
                        Our Community
                    </h1>

                    <h2 className="text-2xl font-semibold">
                        Donate Your Frames. Change a Life.
                    </h2>

                    <p className="text-gray-800 leading-relaxed">
                        Donate unused or gently used frames and help someone see better.
                        At <b>Atal Optical</b>, we make the process simple, transparent,
                        and impactful with a <b>free doorstep pickup anywhere in Canada</b>.
                    </p>

                    <ul className="space-y-2 text-gray-800 font-medium">
                        <li>• Free doorstep pickup from your location</li>
                        <li>• Promote sustainability and reduce waste</li>
                        <li>• Safe, verified, and community-driven process</li>
                    </ul>

                    <div className="bg-green-50 border border-green-200 rounded-xl p-5">
                        <h4 className="font-semibold text-green-800 mb-2">
                            How Pickup Works
                        </h4>
                        <p className="text-green-700 text-sm leading-relaxed">
                            Once you submit the form, our team will review your donation and
                            contact you to schedule a <b>free pickup directly from your doorstep</b>.
                            No shipping, no extra effort required.
                        </p>
                    </div>
                </div>

                {/* ================= RIGHT FORM ================= */}
                <div className="bg-white shadow-xl rounded-2xl p-8 border border-red-400">
                    <h3 className="text-2xl font-bold mb-6 text-[#f00000] text-center">
                        Frame Donation Form
                    </h3>

                    <form onSubmit={handleSubmit} className="grid grid-cols-2 gap-4">
                        <input
                            type="text"
                            placeholder="Full Name"
                            value={formData.name}
                            onChange={(e) => handleChange("name", e.target.value)}
                            className="border p-3 rounded col-span-2"
                            required
                        />

                        <input
                            type="email"
                            placeholder="Email"
                            value={formData.email}
                            onChange={(e) => handleChange("email", e.target.value)}
                            className="border p-3 rounded col-span-2"
                            required
                        />

                        <input
                            type="tel"
                            placeholder="4161234567"
                            value={formData.phone}
                            onChange={(e) =>
                                handleChange(
                                    "phone",
                                    e.target.value.replace(/\D/g, "").slice(0, 10)
                                )
                            }
                            className={`border p-3 rounded col-span-2 ${errors.phone ? "border-red-500" : "border"
                                }`}
                            required
                        />
                        {errors.phone && (
                            <p className="text-red-600 text-sm col-span-2">{errors.phone}</p>
                        )}

                        <input
                            type="text"
                            placeholder="Street Address"
                            value={formData.street}
                            onChange={(e) => handleChange("street", e.target.value)}
                            className="border p-3 rounded col-span-2"
                            required
                        />

                        <input
                            type="text"
                            placeholder="City"
                            value={formData.city}
                            onChange={(e) => handleChange("city", e.target.value)}
                            className="border p-3 rounded"
                            required
                        />

                        <input
                            type="text"
                            placeholder="A1A 1A1"
                            value={formData.postal}
                            onChange={(e) =>
                                handleChange("postal", e.target.value.toUpperCase())
                            }
                            className={`border p-3 rounded ${errors.postal ? "border-red-500" : "border"
                                }`}
                            required
                        />
                        {errors.postal && (
                            <p className="text-red-600 text-sm col-span-2">
                                {errors.postal}
                            </p>
                        )}

                        <select
                            value={formData.province}
                            onChange={(e) => handleChange("province", e.target.value)}
                            className="border p-3 rounded col-span-2"
                            required
                        >
                            <option value="">Select Province</option>
                            {[
                                "Ontario",
                                "Alberta",
                                "British Columbia",
                                "Quebec",
                                "Manitoba",
                                "Saskatchewan",
                                "Nova Scotia",
                                "New Brunswick",
                                "Newfoundland",
                                "Prince Edward Island",
                                "Northwest Territories",
                                "Yukon",
                                "Nunavut",
                            ].map((p) => (
                                <option key={p} value={p}>{p}</option>
                            ))}
                        </select>

                        <input
                            type="text"
                            placeholder="Frame Type : Square, Round, Oval, Rectangle....."
                            value={formData.frameType}
                            onChange={(e) => handleChange("frameType", e.target.value)}
                            className="border p-3 rounded col-span-2"
                            required
                        />
                        <input
                            type="number"
                            placeholder="Enter Frame Quantity"
                            value={formData.frameQuantity}
                            onChange={(e) => handleChange("frameQuantity", e.target.value)}
                            className="border p-3 rounded col-span-2"
                            required
                        />

                        <div className="col-span-2 border-2 border-dashed rounded-xl p-6 text-center">
                            <input
                                ref={fileInputRef}
                                id="frameUpload"
                                type="file"
                                multiple
                                accept="image/*"
                                onChange={handleFileChange}
                                className="hidden"
                            />
                            <label htmlFor="frameUpload" className="cursor-pointer text-gray-600">
                                {formData.frameImages.length > 0
                                    ? `${formData.frameImages.length} file(s) selected`
                                    : "Click to upload frame images"}
                            </label>
                        </div>

                        {formData.frameImages.length > 0 && (
                            <div className="col-span-2 grid grid-cols-3 gap-4 mt-4">
                                {formData.frameImages.map((file, index) => (
                                    <div key={index} className="border rounded-lg p-2 text-center">
                                        <img
                                            src={URL.createObjectURL(file)}
                                            alt="preview"
                                            className="w-full h-24 object-cover rounded-md mb-2"
                                        />
                                        <p className="text-xs truncate">{file.name}</p>

                                        <button
                                            type="button"
                                            onClick={() => {
                                                const updated = formData.frameImages.filter((_, i) => i !== index);
                                                setFormData((prev) => ({
                                                    ...prev,
                                                    frameImages: updated,
                                                }));
                                            }}
                                            className="text-red-500 text-xs mt-1"
                                        >
                                            Remove
                                        </button>
                                    </div>
                                ))}
                            </div>
                        )}

                        {errors.frameImages && (
                            <p className="text-red-600 text-sm col-span-2">
                                {errors.frameImages}
                            </p>
                        )}

                        <button
                            type="submit"
                            className="col-span-2 bg-[#f00000] text-white py-3 rounded-lg font-semibold hover:bg-red-700 transition"
                        >
                            Donate Frames
                        </button>

                        <p className="col-span-2 text-xs text-center text-gray-500">
                            We only use your details to arrange pickup and verify the donation.
                        </p>
                    </form>
                </div>
            </div>
        </div>
    );
};

export default OurCommunity;
