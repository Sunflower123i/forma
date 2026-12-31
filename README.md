````markdown
<div align="center">

# FORMA

### Think beyond floor plans. Design with intelligence.

**An AI-powered architectural planning and design platform that turns land dimensions, human requirements, and design intent into intelligent architectural possibilities.**

[Overview](#-overview) ·
[Features](#-core-capabilities) ·
[Architecture](#-system-architecture) ·
[Getting Started](#-getting-started) ·
[Roadmap](#-roadmap)

---

</div>

## 🏛️ Overview

Designing a home is more than arranging rooms inside a rectangle.

It involves understanding the land, interpreting the requirements of the people who will live in it, balancing spatial relationships, ensuring accessibility, considering natural light and ventilation, and making hundreds of interconnected architectural decisions.

**FORMA aims to bring these decisions into one intelligent design environment.**

FORMA is an AI-powered architectural planning platform that combines constraint-based layout generation, architectural reasoning, interactive 2D CAD editing, 3D visualization, and design validation.

Instead of producing a generic floor plan, FORMA works towards understanding the plot and the user's requirements before generating and evaluating possible designs.

The goal is simple:

> Make architectural planning more intelligent, interactive, and accessible.

## ✨ Core Capabilities

### 1. Intelligent Architectural Consultation

A progressive consultation workflow that gathers information before design generation.

- Plot dimensions and orientation.
- Road-facing direction and setbacks.
- Building configuration and number of floors.
- Residential, commercial, mixed-use, and rental requirements.
- Room requirements and size preferences.
- Parking, staircase, utility, balcony, and other optional spaces.
- Budget and architectural preferences.

The consultation adapts its questions based on the building requirements instead of forcing every user through the same questionnaire.

### 2. Constraint-Based Floor Plan Generation

FORMA uses an architectural layout engine to explore different spatial arrangements.

- Multiple layout strategies and architectural typologies.
- Plot-aware room placement.
- Narrow-plot planning strategies.
- Residential and commercial configurations.
- Mixed-use and multi-unit rental layouts.
- Room adjacency and accessibility constraints.
- Spatial proportion and dimensional validation.
- Alternative generation and comparative scoring.

The objective is to generate layouts that are not only geometrically valid, but also functionally meaningful.

### 3. Architectural Validation & Design Intelligence

A layout should be evaluated beyond whether its rooms fit inside the plot.

FORMA incorporates checks for:

- Room accessibility and circulation.
- Room proportions and usable dimensions.
- Door and window placement.
- Opening overlaps and geometric conflicts.
- Staircase connectivity and alignment.
- Commercial and residential access separation.
- Exterior exposure and ventilation opportunities.
- Architectural quality and functional warnings.

Validation distinguishes geometric problems, functional concerns, and architectural quality issues.

### 4. Interactive 2D CAD Studio

A design workspace for interacting with generated floor plans.

- Room selection and spatial editing.
- Dragging and resizing.
- Live dimensions and room areas.
- Doors, windows, and openings.
- Grid-based positioning and snapping.
- Design validation during editing.

### 5. Real-Time 3D Visualization

Explore the generated building in a three-dimensional environment.

- 3D architectural visualization.
- Multi-floor representation.
- Spatial and structural geometry.
- Doors, windows, and openings.
- Material and facade visualization.

### 6. AI-Assisted Design

FORMA is designed to support natural-language interaction with architectural models.

The long-term direction is to let users communicate design changes in ordinary language while keeping the underlying architectural model consistent.

### 7. Cost Estimation & Export

The platform also builds on a shared architectural model to support:

- Bill of Quantities (BOQ).
- Material and quantity estimation.
- Building rule checks.
- CAD export through DXF.
- Structured design data.

## 🧠 System Architecture

FORMA follows a shared-model approach.

The central `HouseModel` acts as the single source of truth for the architectural design. Different subsystems derive their representations and calculations from this model.

```text
                 USER REQUIREMENTS
                        |
                        v
              ARCHITECTURAL CONSULTATION
                        |
                        v
               LAYOUT GENERATION ENGINE
                        |
                        v
                 CANDIDATE EVALUATION
                        |
                        v
                  HouseModel
               (Single Source of Truth)
                        |
          +-------------+-------------+
          |             |             |
          v             v             v
       2D CAD          3D VIEW       VALIDATION
       EDITOR          ENGINE        ENGINE
          |             |             |
          +-------------+-------------+
                        |
             +----------+----------+
             |          |          |
             v          v          v
            BOQ        RULES      EXPORT
             |          |          |
             +----------+----------+
                        |
                        v
              ARCHITECTURAL OUTPUT

how do i put in github?
````
